const RE_YOUTUBE = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/85.0.4183.83 Safari/537.36,gzip(gfe)';
const RE_XML_TRANSCRIPT = /<text start="([^"]*)" dur="([^"]*)">([^<]*)<\/text>/g;

const INNERTUBE_API_URL = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const INNERTUBE_CLIENT_VERSION = '20.10.38';
const INNERTUBE_CONTEXT = {
  client: {
    clientName: 'ANDROID',
    clientVersion: INNERTUBE_CLIENT_VERSION
  }
};
const INNERTUBE_USER_AGENT = `com.google.android.youtube/${INNERTUBE_CLIENT_VERSION} (Linux; U; Android 14)`;

class YoutubeTranscriptHelper {
  /**
   * Extract 11-character video ID from a YouTube URL or raw video ID string.
   * @param {string} videoIdOrUrl - Video ID or full YouTube URL.
   * @returns {string} The 11-character video ID.
   */
  static retrieveVideoId(videoIdOrUrl) {
    if (typeof videoIdOrUrl !== 'string') {
      throw new Error('Video ID or URL must be a string.');
    }
    const trimmed = videoIdOrUrl.trim();
    if (trimmed.length === 11 && !trimmed.includes('/') && !trimmed.includes('?')) {
      return trimmed;
    }
    const match = trimmed.match(RE_YOUTUBE);
    if (match && match[1]) {
      return match[1];
    }
    throw new Error('Could not retrieve YouTube video ID from input.');
  }

  /**
   * Fetch a transcript for a given video ID or URL.
   * @param {string} videoIdOrUrl - The video ID or URL.
   * @param {{lang?: string}} [config] - Config options like language selection.
   * @returns {Promise<Array<{text: string, duration: number, offset: number, lang?: string}>>} List of transcript segments.
   */
  static async fetchTranscript(videoIdOrUrl, config = {}) {
    const videoId = this.retrieveVideoId(videoIdOrUrl);
    const innerTubeResult = await this.fetchViaInnerTube(videoId, config);
    if (innerTubeResult) {
      return innerTubeResult;
    }
    return this.fetchViaWebPage(videoId, config);
  }

  /**
   * Fetch transcript segments using YouTube's InnerTube API.
   * @param {string} videoId - The 11-character video ID.
   * @param {{lang?: string}} [config] - Config options.
   * @returns {Promise<Array<{text: string, duration: number, offset: number, lang?: string}>|null>} List of segments or null on failure.
   */
  static async fetchViaInnerTube(videoId, config = {}) {
    try {
      const response = await fetch(INNERTUBE_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': INNERTUBE_USER_AGENT
        },
        body: JSON.stringify({
          context: INNERTUBE_CONTEXT,
          videoId
        })
      });
      if (!response.ok) {
        return null;
      }
      const data = await response.json();
      const captionTracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!Array.isArray(captionTracks) || captionTracks.length === 0) {
        return null;
      }
      return this.fetchTranscriptFromTracks(captionTracks, videoId, config);
    } catch {
      return null;
    }
  }

  /**
   * Fetch transcript segments using the video web page fallback.
   * @param {string} videoId - The 11-character video ID.
   * @param {{lang?: string}} [config] - Config options.
   * @returns {Promise<Array<{text: string, duration: number, offset: number, lang?: string}>>} List of segments.
   */
  static async fetchViaWebPage(videoId, config = {}) {
    const response = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        ...(config.lang && { 'Accept-Language': config.lang }),
        'User-Agent': USER_AGENT
      }
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch YouTube page: HTTP ${response.status}`);
    }
    const html = await response.text();
    if (html.includes('class="g-recaptcha"')) {
      throw new Error('YouTube requires captcha to access this video.');
    }
    if (!html.includes('"playabilityStatus":')) {
      throw new Error('Video is no longer available.');
    }
    const playerResponse = this.parseInlineJson(html, 'ytInitialPlayerResponse');
    const captionTracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!Array.isArray(captionTracks) || captionTracks.length === 0) {
      throw new Error('Transcripts are disabled or not available for this video.');
    }
    return this.fetchTranscriptFromTracks(captionTracks, videoId, config);
  }

  /**
   * Parse inline JSON data from window globals within video HTML page.
   * @param {string} html - HTML string.
   * @param {string} globalName - Name of the global variable.
   * @returns {object|null} Parsed JSON object.
   */
  static parseInlineJson(html, globalName) {
    const startToken = `var ${globalName} = `;
    const startIndex = html.indexOf(startToken);
    if (startIndex === -1) {
      return null;
    }
    const jsonStart = startIndex + startToken.length;
    let depth = 0;
    for (let i = jsonStart; i < html.length; i++) {
      if (html[i] === '{') {
        depth++;
      } else if (html[i] === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(jsonStart, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }

  /**
   * Fetch the XML transcript data from the selected caption track and parse it.
   * @param {Array<object>} captionTracks - List of caption track metadata objects.
   * @param {string} videoId - The 11-character video ID.
   * @param {{lang?: string}} [config] - Config options.
   * @returns {Promise<Array<{text: string, duration: number, offset: number, lang?: string}>>} List of segments.
   */
  static async fetchTranscriptFromTracks(captionTracks, videoId, config = {}) {
    if (config.lang && !captionTracks.some((t) => t.languageCode === config.lang)) {
      throw new Error(`Transcript not available in ${config.lang}.`);
    }
    const track = config.lang
      ? captionTracks.find((t) => t.languageCode === config.lang)
      : captionTracks[0];
    const transcriptUrl = track.baseUrl;
    try {
      const parsedUrl = new URL(transcriptUrl);
      if (!parsedUrl.hostname.endsWith('.youtube.com')) {
        throw new Error('Invalid transcript URL domain.');
      }
    } catch (e) {
      throw new Error(`Invalid transcript URL: ${e.message}`);
    }
    const response = await fetch(transcriptUrl, {
      headers: {
        ...(config.lang && { 'Accept-Language': config.lang }),
        'User-Agent': USER_AGENT
      }
    });
    if (!response.ok) {
      throw new Error('Failed to retrieve caption XML.');
    }
    const xml = await response.text();
    const lang = config.lang || track.languageCode;
    return this.parseTranscriptXml(xml, lang);
  }

  /**
   * Parse XML transcript body and return normalized segment objects.
   * @param {string} xml - XML transcript text.
   * @param {string} lang - Language code of the segments.
   * @returns {Array<{text: string, duration: number, offset: number, lang?: string}>} Normalized segments.
   */
  static parseTranscriptXml(xml, lang) {
    const results = [];
    const pRegex = /<p\s+t="(\d+)"\s+d="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
    let match;
    while ((match = pRegex.exec(xml)) !== null) {
      const startMs = parseInt(match[1], 10);
      const durMs = parseInt(match[2], 10);
      const inner = match[3];
      let text = '';
      const sRegex = /<s[^>]*>([^<]*)<\/s>/g;
      let sMatch;
      while ((sMatch = sRegex.exec(inner)) !== null) {
        text += sMatch[1];
      }
      if (!text) {
        text = inner.replace(/<[^>]+>/g, '');
      }
      text = this.decodeEntities(text).trim();
      if (text) {
        results.push({
          text,
          duration: durMs / 1000,
          offset: startMs / 1000,
          lang
        });
      }
    }
    if (results.length > 0) {
      return results;
    }
    const classicResults = [...xml.matchAll(RE_XML_TRANSCRIPT)];
    return classicResults.map((res) => ({
      text: this.decodeEntities(res[3]),
      duration: parseFloat(res[2]),
      offset: parseFloat(res[1]),
      lang
    }));
  }

  /**
   * Decode XML entities in a string.
   * @param {string} text - Text to decode.
   * @returns {string} Decoded text.
   */
  static decodeEntities(text) {
    return text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
        String.fromCodePoint(parseInt(hex, 16))
      )
      .replace(/&#(\d+);/g, (_, dec) =>
        String.fromCodePoint(parseInt(dec, 10))
      );
  }

  /**
   * Format transcript offset in seconds to a human-readable [MM:SS] or [HH:MM:SS] timestamp.
   * @param {number} seconds - Number of seconds.
   * @returns {string} Timestamp string.
   */
  static formatTimestamp(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  /**
   * Convert segments into a formatted Markdown string.
   * @param {string} videoId - Video ID.
   * @param {Array<{text: string, duration: number, offset: number}>} segments - Transcript segments.
   * @returns {string} Markdown formatted transcript.
   */
  static formatAsMarkdown(videoId, segments) {
    const header = `## Transcript for YouTube Video (ID: ${videoId})\n\n`;
    const lines = segments.map((seg) => {
      const timestamp = this.formatTimestamp(seg.offset);
      return `[${timestamp}] ${seg.text}`;
    });
    return header + lines.join('\n');
  }
}

module.exports = { YoutubeTranscriptHelper };
