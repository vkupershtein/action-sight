const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Parse simple CLI flags (--key value) into a key-value map.
 * @param {string[]} argv - Command-line arguments excluding node and script path.
 * @returns {Record<string, string>}
 */
function parseCliArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      continue;
    }
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      result[key] = next;
      index += 1;
    } else {
      result[key] = 'true';
    }
  }
  return result;
}

/**
 * Normalize a GitHub release tag into a plain semantic version string.
 * @param {string} tag - Release tag such as "v1.3.18".
 * @returns {string}
 */
function normalizeVersionFromTag(tag) {
  return String(tag || '').trim().replace(/^[vV]/, '');
}

/**
 * Infer the macOS architecture label from a zip asset path or filename.
 * @param {string} filePath - Absolute or relative path to the macOS zip artifact.
 * @returns {'arm64' | 'x64' | 'universal'}
 */
function inferMacZipArch(filePath) {
  const normalized = String(filePath || '').toLowerCase();
  if (normalized.includes('universal')) {
    return 'universal';
  }
  if (normalized.includes('arm64')) {
    return 'arm64';
  }
  if (normalized.includes('x64') || normalized.includes('amd64')) {
    return 'x64';
  }
  return 'arm64';
}

/**
 * Recursively collect macOS .zip release archives under a root directory.
 * @param {string} rootDir - Root directory containing downloaded release artifacts.
 * @param {typeof fs} [fsModule] - Injectable filesystem module.
 * @returns {string[]}
 */
function findMacZipFiles(rootDir, fsModule = fs) {
  if (!fsModule.existsSync(rootDir)) {
    return [];
  }

  const results = [];

  /**
   * Traverse subdirectories and collect matching darwin zip files.
   * @param {string} currentDir - Directory currently being scanned.
   * @returns {void}
   */
  function walk(currentDir) {
    const entries = fsModule.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const lowerFullPath = fullPath.toLowerCase();
      if (lowerFullPath.endsWith('.zip') && lowerFullPath.includes('darwin')) {
        results.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return results.sort();
}

/**
 * Compute the SHA-256 hex digest and byte size of a file.
 * @param {string} filePath - Path to the archive file.
 * @param {typeof fs} [fsModule] - Injectable filesystem module.
 * @returns {{ sha256: string, size: number }}
 */
function computeFileDigestAndSize(filePath, fsModule = fs) {
  const buffer = fsModule.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { sha256, size: buffer.length };
}

/**
 * Build a Squirrel.Mac static JSON update manifest payload for a single macOS zip artifact.
 * @param {object} options - Manifest generation parameters.
 * @param {string} options.version - Normalized semantic version (without leading "v").
 * @param {string} options.tag - Release tag (e.g. "v1.3.18").
 * @param {string} options.repo - GitHub repository slug ("owner/repo").
 * @param {string} options.fileName - Zip asset filename as uploaded to the release.
 * @param {string} options.sha256 - Hex-encoded SHA-256 checksum of the zip file.
 * @param {number} options.size - File size in bytes.
 * @param {string} options.publishedAt - ISO-8601 publication timestamp.
 * @param {string} [options.notes] - Optional release notes text.
 * @returns {object}
 */
function buildMacUpdateManifest({
  version,
  tag,
  repo,
  fileName,
  sha256,
  size,
  publishedAt,
  notes
}) {
  const encodedTag = encodeURIComponent(tag);
  const encodedFileName = encodeURIComponent(fileName);
  const downloadUrl = `https://github.com/${repo}/releases/download/${encodedTag}/${encodedFileName}`;

  return {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          pub_date: publishedAt,
          notes: notes || `Release ${tag}`,
          name: tag,
          url: downloadUrl,
          sha256,
          size
        }
      }
    ]
  };
}

/**
 * Generate releases-darwin-<arch>.json manifests for every macOS zip found in artifactsDir.
 * @param {object} options - Generation options.
 * @param {string} options.artifactsDir - Directory containing release artifacts.
 * @param {string} options.outputDir - Directory where JSON manifests should be written.
 * @param {string} options.tag - GitHub release tag.
 * @param {string} options.repo - GitHub repository slug ("owner/repo").
 * @param {string} [options.publishedAt] - ISO-8601 timestamp string.
 * @param {string} [options.notes] - Optional release notes text.
 * @param {typeof fs} [options.fsModule] - Injectable filesystem module.
 * @returns {Array<{ arch: string, manifestPath: string, fileName: string, manifest: object }>}
 */
function generateMacUpdateManifests({
  artifactsDir,
  outputDir,
  tag,
  repo,
  publishedAt = new Date().toISOString(),
  notes,
  fsModule = fs
}) {
  const version = normalizeVersionFromTag(tag);
  if (!version) {
    throw new Error(`Invalid release tag for manifest generation: "${tag}"`);
  }
  if (!repo || !repo.includes('/')) {
    throw new Error(`Invalid GitHub repository slug: "${repo}"`);
  }

  const zipFiles = findMacZipFiles(artifactsDir, fsModule);
  if (zipFiles.length === 0) {
    throw new Error(`No macOS darwin .zip artifacts found under "${artifactsDir}"`);
  }

  fsModule.mkdirSync(outputDir, { recursive: true });
  const written = [];
  const seenArchs = new Set();

  for (const zipPath of zipFiles) {
    const arch = inferMacZipArch(zipPath);
    if (seenArchs.has(arch)) {
      continue;
    }
    seenArchs.add(arch);

    const fileName = path.basename(zipPath);
    const { sha256, size } = computeFileDigestAndSize(zipPath, fsModule);
    const manifest = buildMacUpdateManifest({
      version,
      tag,
      repo,
      fileName,
      sha256,
      size,
      publishedAt,
      notes
    });
    const manifestPath = path.join(outputDir, `releases-darwin-${arch}.json`);
    fsModule.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    written.push({ arch, manifestPath, fileName, manifest });
  }

  return written;
}

/**
 * CLI entry point for generating macOS update manifests during GitHub Actions releases.
 * @returns {void}
 */
function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const artifactsDir = args['artifacts-dir'] || 'release-artifacts';
  const outputDir = args['output-dir'] || path.join(artifactsDir, 'manifests');
  const tag = args.tag || process.env.GITHUB_REF_NAME || '';
  const repo = args.repo || process.env.GITHUB_REPOSITORY || '';
  const publishedAt = args['published-at'] || new Date().toISOString();

  const generated = generateMacUpdateManifests({
    artifactsDir,
    outputDir,
    tag,
    repo,
    publishedAt
  });

  for (const entry of generated) {
    console.log(`[mac-update-manifest] Generated ${entry.manifestPath} for ${entry.fileName}`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[mac-update-manifest] ${error?.message || error}`);
    process.exitCode = 1;
  }
}

module.exports = {
  parseCliArgs,
  normalizeVersionFromTag,
  inferMacZipArch,
  findMacZipFiles,
  buildMacUpdateManifest,
  generateMacUpdateManifests
};
