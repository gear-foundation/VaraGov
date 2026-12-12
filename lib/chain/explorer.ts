export function varaExplorerUrl(resource: "account" | "block" | "extrinsic" | "referenda", id: string | number) {
  return `https://explorer.vara.network/${resource}/${encodeURIComponent(id)}`;
}
