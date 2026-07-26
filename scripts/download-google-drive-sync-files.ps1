param(
  [string]$OutputDirectory = "",
  [switch]$ListOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Get-RepoRoot {
  <#
  .SYNOPSIS
  Resolve the repository root for this script.
  #>
  return (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
}

function Read-JsonFile {
  <#
  .SYNOPSIS
  Read a JSON file into an object when it exists.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    return $null
  }

  $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
  if ([string]::IsNullOrWhiteSpace($raw)) {
    return $null
  }

  return $raw | ConvertFrom-Json
}

function Read-DotEnvValue {
  <#
  .SYNOPSIS
  Read one variable from a dotenv file.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [Parameter(Mandatory = $true)]
    [string]$Key
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    return ""
  }

  $lines = Get-Content -LiteralPath $Path -Encoding UTF8
  foreach ($lineRaw in $lines) {
    $line = [string]$lineRaw
    if ([string]::IsNullOrWhiteSpace($line)) {
      continue
    }

    $trimmed = $line.Trim()
    if ($trimmed.StartsWith("#")) {
      continue
    }

    $prefix = "$Key="
    if (-not $trimmed.StartsWith($prefix)) {
      continue
    }

    $value = $trimmed.Substring($prefix.Length).Trim()
    if (
      ($value.StartsWith('"') -and $value.EndsWith('"')) -or
      ($value.StartsWith("'") -and $value.EndsWith("'"))
    ) {
      $value = $value.Substring(1, $value.Length - 2)
    }

    return $value.Trim()
  }

  return ""
}

function Get-GoogleOAuthConfig {
  <#
  .SYNOPSIS
  Resolve the Google OAuth client configuration used by the app.
  #>
  $repoRoot = Get-RepoRoot
  $envPath = Join-Path $repoRoot ".env"
  $buildConfigPath = Join-Path $repoRoot "build\google-drive-oauth-config.json"

  $clientId = [string]::Empty
  $clientSecret = [string]::Empty

  if ($env:PROMPTCATCHER_GOOGLE_CLIENT_ID) {
    $clientId = $env:PROMPTCATCHER_GOOGLE_CLIENT_ID.Trim()
  }
  if ($env:PROMPTCATCHER_GOOGLE_CLIENT_SECRET) {
    $clientSecret = $env:PROMPTCATCHER_GOOGLE_CLIENT_SECRET.Trim()
  }

  if ([string]::IsNullOrWhiteSpace($clientId)) {
    $clientId = Read-DotEnvValue -Path $envPath -Key "PROMPTCATCHER_GOOGLE_CLIENT_ID"
  }
  if ([string]::IsNullOrWhiteSpace($clientSecret)) {
    $clientSecret = Read-DotEnvValue -Path $envPath -Key "PROMPTCATCHER_GOOGLE_CLIENT_SECRET"
  }

  if (([string]::IsNullOrWhiteSpace($clientId) -or [string]::IsNullOrWhiteSpace($clientSecret)) -and (Test-Path -LiteralPath $buildConfigPath)) {
    $buildConfig = Read-JsonFile -Path $buildConfigPath
    if ($null -ne $buildConfig) {
      if ([string]::IsNullOrWhiteSpace($clientId)) {
        if ($buildConfig.clientId) {
          $clientId = [string]$buildConfig.clientId
        } elseif ($buildConfig.googleClientId) {
          $clientId = [string]$buildConfig.googleClientId
        }
      }
      if ([string]::IsNullOrWhiteSpace($clientSecret)) {
        if ($buildConfig.clientSecret) {
          $clientSecret = [string]$buildConfig.clientSecret
        } elseif ($buildConfig.googleClientSecret) {
          $clientSecret = [string]$buildConfig.googleClientSecret
        }
      }
    }
  }

  if ([string]::IsNullOrWhiteSpace($clientId) -or [string]::IsNullOrWhiteSpace($clientSecret)) {
    throw "Google OAuth client id/secret not found in environment, .env, or build\google-drive-oauth-config.json."
  }

  return @{
    ClientId = $clientId.Trim()
    ClientSecret = $clientSecret.Trim()
  }
}

function New-CodeVerifier {
  <#
  .SYNOPSIS
  Generate one PKCE code verifier.
  #>
  $bytes = New-Object byte[] 64
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $base64 = [Convert]::ToBase64String($bytes)
  return $base64.Replace('+', '-').Replace('/', '_').TrimEnd('=')
}

function ConvertTo-CodeChallenge {
  <#
  .SYNOPSIS
  Create the PKCE code challenge for one verifier.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$Verifier
  )

  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash([System.Text.Encoding]::ASCII.GetBytes($Verifier))
  } finally {
    $sha.Dispose()
  }

  $base64 = [Convert]::ToBase64String($hash)
  return $base64.Replace('+', '-').Replace('/', '_').TrimEnd('=')
}

function New-StateToken {
  <#
  .SYNOPSIS
  Generate one OAuth state token.
  #>
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $base64 = [Convert]::ToBase64String($bytes)
  return $base64.Replace('+', '-').Replace('/', '_').TrimEnd('=')
}

function Invoke-FormPostJson {
  <#
  .SYNOPSIS
  Submit one form-urlencoded POST request and parse the JSON response.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$Uri,
    [Parameter(Mandatory = $true)]
    [hashtable]$Body
  )

  try {
    return Invoke-RestMethod -Method Post -Uri $Uri -ContentType "application/x-www-form-urlencoded" -Body $Body
  } catch {
    $response = $_.Exception.Response
    if ($null -ne $response) {
      $stream = $response.GetResponseStream()
      if ($null -ne $stream) {
        $reader = New-Object System.IO.StreamReader($stream)
        try {
          $details = $reader.ReadToEnd()
        } finally {
          $reader.Dispose()
        }
        if (-not [string]::IsNullOrWhiteSpace($details)) {
          throw "HTTP request failed: $details"
        }
      }
    }
    throw
  }
}

function Get-GoogleAccessToken {
  <#
  .SYNOPSIS
  Run a browser OAuth flow and return a Google access token for appDataFolder.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$ClientId,
    [Parameter(Mandatory = $true)]
    [string]$ClientSecret
  )

  Add-Type -AssemblyName System.Web

  $listener = [System.Net.HttpListener]::new()
  $port = Get-Random -Minimum 49152 -Maximum 65535
  $redirectUri = "http://127.0.0.1:$port/google-sync/callback/"
  $listener.Prefixes.Add($redirectUri)
  $listener.Start()

  $state = New-StateToken
  $verifier = New-CodeVerifier
  $challenge = ConvertTo-CodeChallenge -Verifier $verifier

  $authUri = "https://accounts.google.com/o/oauth2/v2/auth" +
    "?client_id=$([System.Uri]::EscapeDataString($ClientId))" +
    "&redirect_uri=$([System.Uri]::EscapeDataString($redirectUri))" +
    "&response_type=code" +
    "&scope=$([System.Uri]::EscapeDataString('https://www.googleapis.com/auth/drive.appdata'))" +
    "&access_type=offline" +
    "&prompt=consent" +
    "&code_challenge=$([System.Uri]::EscapeDataString($challenge))" +
    "&code_challenge_method=S256" +
    "&state=$([System.Uri]::EscapeDataString($state))"

  Write-Host "Opening browser for Google login..."
  Start-Process $authUri | Out-Null

  try {
    $contextTask = $listener.GetContextAsync()
    if (-not $contextTask.Wait(180000)) {
      throw "Google OAuth timed out after 180 seconds."
    }

    $context = $contextTask.Result
    $request = $context.Request
    $response = $context.Response

    try {
      $returnedState = $request.QueryString["state"]
      $authCode = $request.QueryString["code"]
      $oauthError = $request.QueryString["error"]

      if ($returnedState -ne $state) {
        $response.StatusCode = 400
        $buffer = [System.Text.Encoding]::UTF8.GetBytes("Invalid OAuth state. You can close this tab.")
        $response.OutputStream.Write($buffer, 0, $buffer.Length)
        throw "Google OAuth state validation failed."
      }

      if (-not [string]::IsNullOrWhiteSpace($oauthError)) {
        $response.StatusCode = 400
        $buffer = [System.Text.Encoding]::UTF8.GetBytes("Google authorization failed. You can close this tab.")
        $response.OutputStream.Write($buffer, 0, $buffer.Length)
        throw "Google OAuth failed: $oauthError"
      }

      if ([string]::IsNullOrWhiteSpace($authCode)) {
        $response.StatusCode = 400
        $buffer = [System.Text.Encoding]::UTF8.GetBytes("Missing authorization code. You can close this tab.")
        $response.OutputStream.Write($buffer, 0, $buffer.Length)
        throw "Google OAuth callback did not include an authorization code."
      }

      $response.StatusCode = 200
      $successBuffer = [System.Text.Encoding]::UTF8.GetBytes("Google Drive authorization succeeded. You can close this tab.")
      $response.OutputStream.Write($successBuffer, 0, $successBuffer.Length)

      $tokenResponse = Invoke-FormPostJson -Uri "https://oauth2.googleapis.com/token" -Body @{
        client_id = $ClientId
        client_secret = $ClientSecret
        code = $authCode
        code_verifier = $verifier
        grant_type = "authorization_code"
        redirect_uri = $redirectUri
      }

      if ([string]::IsNullOrWhiteSpace([string]$tokenResponse.access_token)) {
        throw "Google token exchange succeeded but returned no access token."
      }

      return [string]$tokenResponse.access_token
    } finally {
      $response.OutputStream.Close()
      $response.Close()
    }
  } finally {
    $listener.Stop()
    $listener.Close()
  }
}

function Get-AppDataFiles {
  <#
  .SYNOPSIS
  List files stored in Google Drive appDataFolder.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$AccessToken
  )

  $headers = @{
    Authorization = "Bearer $AccessToken"
  }
  $uri = "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name,mimeType,size,modifiedTime)"
  $result = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
  if ($null -eq $result -or $null -eq $result.files) {
    return @()
  }
  return @($result.files)
}

function Get-OutputDirectory {
  <#
  .SYNOPSIS
  Resolve the local output directory for downloaded files.
  #>
  param(
    [string]$RequestedPath
  )

  if (-not [string]::IsNullOrWhiteSpace($RequestedPath)) {
    return [System.IO.Path]::GetFullPath($RequestedPath)
  }

  $repoRoot = Get-RepoRoot
  $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  return (Join-Path $repoRoot "tmp\google-drive-sync-export-$timestamp")
}

function Save-AppDataFiles {
  <#
  .SYNOPSIS
  Download appDataFolder files to one local directory.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$AccessToken,
    [Parameter(Mandatory = $true)]
    [array]$Files,
    [Parameter(Mandatory = $true)]
    [string]$DirectoryPath
  )

  $headers = @{
    Authorization = "Bearer $AccessToken"
  }

  New-Item -ItemType Directory -Path $DirectoryPath -Force | Out-Null

  $metadataPath = Join-Path $DirectoryPath "file-list.json"
  $Files | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $metadataPath -Encoding UTF8

  foreach ($file in $Files) {
    $safeName = [System.IO.Path]::GetFileName([string]$file.name)
    $targetPath = Join-Path $DirectoryPath $safeName
    $downloadUri = "https://www.googleapis.com/drive/v3/files/$([string]$file.id)?alt=media"
    Invoke-WebRequest -Method Get -Uri $downloadUri -Headers $headers -OutFile $targetPath | Out-Null
    Write-Host "Downloaded $safeName"
  }

  return $metadataPath
}

$oauthConfig = Get-GoogleOAuthConfig
$accessToken = Get-GoogleAccessToken -ClientId $oauthConfig.ClientId -ClientSecret $oauthConfig.ClientSecret
$files = Get-AppDataFiles -AccessToken $accessToken

if ($files.Count -eq 0) {
  Write-Host "No files found in Google Drive appDataFolder."
  exit 0
}

Write-Host ""
Write-Host "Files in Google Drive appDataFolder:"
$files |
  Sort-Object -Property name |
  Select-Object id, name, mimeType, size, modifiedTime |
  Format-Table -AutoSize

if ($ListOnly) {
  exit 0
}

$resolvedOutputDirectory = Get-OutputDirectory -RequestedPath $OutputDirectory
$metadataFile = Save-AppDataFiles -AccessToken $accessToken -Files $files -DirectoryPath $resolvedOutputDirectory

Write-Host ""
Write-Host "Downloaded files to: $resolvedOutputDirectory"
Write-Host "Metadata saved to: $metadataFile"
