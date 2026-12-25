import { ext } from "./browser";

/** True only when every listed origin pattern has been granted. */
export async function hasOrigins(origins: readonly string[]): Promise<boolean> {
  try {
    return await ext().permissions.contains({ origins: [...origins] });
  } catch {
    return false;
  }
}
