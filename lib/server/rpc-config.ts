export function devPreviewEnabled() {
  return process.env.VARA_DEV_PREVIEW === "1";
}

function websocketUrl(value: string) {
  const url = new URL(value);
  if (!["ws:", "wss:"].includes(url.protocol)) throw new Error("Vara RPC must use ws:// or wss://");
  return url.href;
}

export function serverRpc() {
  const rpc = process.env.VARA_RPC_URL?.trim();
  if (!rpc && devPreviewEnabled()) throw new Error("VARA_RPC_URL is required in Vara dev preview mode");
  return rpc ? websocketUrl(rpc) : undefined;
}

export function browserRpc() {
  const rpc = serverRpc();
  const browser = process.env.VARA_BROWSER_RPC_URL?.trim();
  if (browser && !rpc) throw new Error("VARA_BROWSER_RPC_URL requires VARA_RPC_URL");
  return browser ? websocketUrl(browser) : rpc;
}
