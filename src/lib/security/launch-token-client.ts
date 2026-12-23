const HEADER = "x-cahoots-token";
let token = "";

export function setLaunchToken(value: string) {
  token = value;
}

/** Headers to spread into any fetch to a Cahoots API route. */
export function launchHeaders(): Record<string, string> {
  return token ? { [HEADER]: token } : {};
}
