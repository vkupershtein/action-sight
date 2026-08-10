const test = require('node:test');
const assert = require('node:assert/strict');
const { YoutubeTranscriptHelper } = require('../youtube-transcript-helper');
const { createWebFetchTools } = require('../web-fetch-tool');

/**
 * Test retrieveVideoId for extracting YouTube IDs from different formats.
 */
test('YoutubeTranscriptHelper: retrieveVideoId parses various formats correctly', () => {
  const cases = [
    { input: 'dQw4w9WgXcQ', expected: 'dQw4w9WgXcQ' },
    { input: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', expected: 'dQw4w9WgXcQ' },
    { input: 'https://youtu.be/dQw4w9WgXcQ', expected: 'dQw4w9WgXcQ' },
    { input: 'https://www.youtube.com/embed/dQw4w9WgXcQ', expected: 'dQw4w9WgXcQ' },
    { input: 'https://www.youtube.com/shorts/dQw4w9WgXcQ', expected: 'dQw4w9WgXcQ' },
    { input: 'https://youtube.com/shorts/dQw4w9WgXcQ?feature=share', expected: 'dQw4w9WgXcQ' }
  ];

  for (const tc of cases) {
    const res = YoutubeTranscriptHelper.retrieveVideoId(tc.input);
    assert.equal(res, tc.expected);
  }
});

/**
 * Test retrieveVideoId error handling for invalid input formats.
 */
test('YoutubeTranscriptHelper: retrieveVideoId throws for invalid input formats', () => {
  const invalidInputs = [
    'short',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    '',
    12345,
    null,
    undefined
  ];

  for (const input of invalidInputs) {
    assert.throws(() => {
      YoutubeTranscriptHelper.retrieveVideoId(input);
    });
  }
});

/**
 * Test formatTimestamp to verify offset formatting to human-readable strings.
 */
test('YoutubeTranscriptHelper: formatTimestamp formats seconds correctly', () => {
  const cases = [
    { input: 0, expected: '00:00' },
    { input: 45, expected: '00:45' },
    { input: 60, expected: '01:00' },
    { input: 3599, expected: '59:59' },
    { input: 3600, expected: '01:00:00' },
    { input: 3665, expected: '01:01:05' }
  ];

  for (const tc of cases) {
    const res = YoutubeTranscriptHelper.formatTimestamp(tc.input);
    assert.equal(res, tc.expected);
  }
});

/**
 * Test parseTranscriptXml with srv3 format XML input.
 */
test('YoutubeTranscriptHelper: parseTranscriptXml parses srv3 XML correctly', () => {
  const xml = `
    <transcript>
      <p t="1000" d="2000"><s>Hello</s><s> world</s></p>
      <p t="4500" d="1500">Test paragraph</p>
    </transcript>
  `;
  const result = YoutubeTranscriptHelper.parseTranscriptXml(xml, 'en');
  assert.equal(result.length, 2);
  assert.equal(result[0].text, 'Hello world');
  assert.equal(result[0].offset, 1);
  assert.equal(result[0].duration, 2);
  assert.equal(result[1].text, 'Test paragraph');
  assert.equal(result[1].offset, 4.5);
  assert.equal(result[1].duration, 1.5);
});

/**
 * Test parseTranscriptXml with classic format XML input.
 */
test('YoutubeTranscriptHelper: parseTranscriptXml parses classic XML correctly', () => {
  const xml = `
    <transcript>
      <text start="1.5" dur="2.3">Hello classic world</text>
      <text start="5.0" dur="1.0">Second line</text>
    </transcript>
  `;
  const result = YoutubeTranscriptHelper.parseTranscriptXml(xml, 'en');
  assert.equal(result.length, 2);
  assert.equal(result[0].text, 'Hello classic world');
  assert.equal(result[0].offset, 1.5);
  assert.equal(result[0].duration, 2.3);
  assert.equal(result[1].text, 'Second line');
  assert.equal(result[1].offset, 5.0);
  assert.equal(result[1].duration, 1.0);
});

/**
 * Test decodeEntities to ensure XML and numeric HTML entities are correctly decoded.
 */
test('YoutubeTranscriptHelper: decodeEntities decodes HTML and XML entities', () => {
  const input = 'This &amp; that &lt;b&gt; &quot;quotes&quot; &apos;apostrophe&#39; &#x3A;';
  const decoded = YoutubeTranscriptHelper.decodeEntities(input);
  assert.equal(decoded, "This & that <b> \"quotes\" 'apostrophe' :");
});

/**
 * Test fetch_youtube_transcript tool integration with mocking.
 */
test('YoutubeTranscript tool integration: success, caching, and max uses limits', async () => {
  const mockXml = `
    <transcript>
      <text start="0.0" dur="2.0">Test output</text>
    </transcript>
  `;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    return {
      ok: true,
      text: async () => mockXml,
      json: async () => ({
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [{
              baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ',
              languageCode: 'en'
            }]
          }
        }
      })
    };
  };

  try {
    const mockCache = new Map();
    const tools = createWebFetchTools({
      cache: mockCache,
      maxUses: 2
    });

    const res1 = await tools.fetch_youtube_transcript.execute({ urlOrId: 'dQw4w9WgXcQ' });
    assert.equal(res1.ok, true);
    assert.equal(res1.status, 'success');
    assert.equal(res1.videoId, 'dQw4w9WgXcQ');
    assert.ok(res1.markdown.includes('Test output'));

    const res2 = await tools.fetch_youtube_transcript.execute({ urlOrId: 'dQw4w9WgXcQ' });
    assert.equal(res2.ok, true);
    assert.equal(res2.fromCache, true);

    const res3 = await tools.fetch_youtube_transcript.execute({ urlOrId: 'https://youtu.be/other_video' });
    assert.equal(res3.ok, false);
    assert.equal(res3.status, 'failed');
    assert.ok(res3.error.includes('Web fetch limit reached'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
