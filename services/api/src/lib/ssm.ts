import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";

const client = new SSMClient({});
const cache = new Map<string, { value: string; expiresAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

/** Lee un parámetro de SSM (SecureString incluido) con caché en memoria del contenedor Lambda. */
export async function getSsmParameter(name: string): Promise<string> {
  const cached = cache.get(name);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  const res = await client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  const value = res.Parameter?.Value;
  if (!value) {
    throw new Error(`parámetro SSM sin valor: ${name}`);
  }
  cache.set(name, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}
