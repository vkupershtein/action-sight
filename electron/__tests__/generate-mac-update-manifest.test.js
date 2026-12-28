const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  generateMacUpdateManifests,
  inferMacZipArch
} = require('../../scripts/generate-mac-update-manifest');

test('inferMacZipArch detects arm64, x64, and universal archives', () => {
  assert.equal(inferMacZipArch('/out/make/zip/darwin/arm64/ActionSight-darwin-arm64-1.3.18.zip'), 'arm64');
  assert.equal(inferMacZipArch('/out/make/zip/darwin/x64/ActionSight-darwin-x64-1.3.18.zip'), 'x64');
  assert.equal(inferMacZipArch('/out/make/zip/darwin/universal/ActionSight-universal.zip'), 'universal');
});

test('generateMacUpdateManifests writes Squirrel.Mac JSON with SHA-256 and size', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'actionsight-mac-manifest-'));
  try {
    const zipDir = path.join(tempRoot, 'artifacts', 'zip', 'darwin', 'arm64');
    fs.mkdirSync(zipDir, { recursive: true });
    const zipName = 'ActionSight-darwin-arm64-1.3.18.zip';
    const zipPath = path.join(zipDir, zipName);
    const payload = Buffer.from('fake-zip-contents-for-manifest-test');
    fs.writeFileSync(zipPath, payload);

    const outputDir = path.join(tempRoot, 'manifests');
    const results = generateMacUpdateManifests({
      artifactsDir: path.join(tempRoot, 'artifacts'),
      outputDir,
      tag: 'v1.3.18',
      repo: 'vkupershtein/action-sight',
      publishedAt: '2026-12-28T12:00:00Z'
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].arch, 'arm64');

    const manifestPath = path.join(outputDir, 'releases-darwin-arm64.json');
    assert.equal(fs.existsSync(manifestPath), true);

    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const expectedSha256 = crypto.createHash('sha256').update(payload).digest('hex');

    assert.equal(parsed.currentRelease, '1.3.18');
    assert.equal(parsed.releases.length, 1);
    assert.equal(parsed.releases[0].version, '1.3.18');
    assert.equal(parsed.releases[0].updateTo.version, '1.3.18');
    assert.equal(parsed.releases[0].updateTo.name, 'v1.3.18');
    assert.equal(parsed.releases[0].updateTo.pub_date, '2026-12-28T12:00:00Z');
    assert.equal(
      parsed.releases[0].updateTo.url,
      'https://github.com/vkupershtein/action-sight/releases/download/v1.3.18/ActionSight-darwin-arm64-1.3.18.zip'
    );
    assert.equal(parsed.releases[0].updateTo.sha256, expectedSha256);
    assert.equal(parsed.releases[0].updateTo.size, payload.length);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
