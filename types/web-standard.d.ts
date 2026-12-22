/**
 * The small set of web-standard globals that pure packages may use. They exist in
 * browsers, Cloudflare Workers and Node 22. Pure packages deliberately omit the
 * DOM lib, so anything not declared here fails typecheck.
 */
declare const crypto: {
  readonly subtle: {
    digest(algorithm: 'SHA-256', data: ArrayBuffer | ArrayBufferView): Promise<ArrayBuffer>;
  };
  randomUUID(): string;
};

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  constructor(label?: string);
  decode(input?: ArrayBuffer | ArrayBufferView): string;
}
