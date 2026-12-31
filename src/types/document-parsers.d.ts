declare module 'mammoth' {
  export interface MammothResult {
    value: string;
    messages: Array<{ type: string; message: string }>;
  }

  export interface MammothImageElement {
    contentType: string;
    altText?: string;
    readAsBuffer(): Promise<Buffer>;
    readAsBase64String(): Promise<string>;
  }

  export interface ConvertToHtmlOptions {
    convertImage?: unknown;
  }

  export const images: {
    imgElement(
      fn: (image: MammothImageElement) => Promise<Record<string, string>>
    ): unknown;
  };

  export function convertToHtml(
    input: { buffer: Buffer } | { path: string },
    options?: ConvertToHtmlOptions
  ): Promise<MammothResult>;
  export function extractRawText(input: { buffer: Buffer } | { path: string }): Promise<MammothResult>;
}

declare module 'snappyjs' {
  export function uncompress(compressed: Uint8Array): Uint8Array;
  export function compress(uncompressed: Uint8Array): Uint8Array;
}

declare module 'turndown' {
  export interface TurndownNode {
    nodeName?: string;
    getAttribute?(attr: string): string | null;
  }

  export interface TurndownRule {
    filter: string | string[] | ((node: TurndownNode) => boolean);
    replacement: (content: string, node: TurndownNode) => string;
  }

  export interface TurndownOptions {
    headingStyle?: 'setext' | 'atx';
    codeBlockStyle?: 'indented' | 'fenced';
    bulletListMarker?: '-' | '+' | '*';
    emDelimiter?: '_' | '*';
    strongDelimiter?: '**' | '__';
  }

  export default class TurndownService {
    constructor(options?: TurndownOptions);
    use(plugin: unknown): this;
    addRule(key: string, rule: TurndownRule): this;
    turndown(html: string): string;
  }
}

declare module 'turndown-plugin-gfm' {
  export const gfm: unknown;
}
