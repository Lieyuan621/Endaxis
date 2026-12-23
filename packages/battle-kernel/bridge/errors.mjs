export class Unsupported extends Error {
  name = 'Unsupported';
}
export function requireRule(value, name) {
  if (!value) throw new Unsupported(name);
}
