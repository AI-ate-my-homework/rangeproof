// Just enough of semver ranges to honour `engines.node`, without a dependency.

type Version = [number, number, number];

const COMPARATOR = /^(\^|~|>=|<=|>|<|=)?\s*v?(\d+|[x*])(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?$/;

const compare = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const pad = (given: number[]): Version => [given[0] ?? 0, given[1] ?? 0, given[2] ?? 0];

/** The first version past every one starting with `given[0..at]`. */
const above = (given: number[], at: number): Version => pad([...given.slice(0, at), given[at]! + 1]);

function caretPlace(given: number[]): number {
  const first = given.findIndex((part) => part > 0);
  return first < 0 ? given.length - 1 : first;
}

function test(version: Version, operator: string, given: number[]): boolean {
  const low = compare(version, pad(given));
  const last = given.length - 1;
  /** Below the end of what a partial version such as "8" or "8.2" stands for. */
  const within = (at: number) => compare(version, above(given, at)) < 0;
  const exact = () => (given.length === 3 ? low === 0 : low >= 0 && within(last));
  switch (operator) {
    case "^":
      return low >= 0 && within(caretPlace(given));
    case "~":
      return low >= 0 && within(Math.min(last, 1));
    case ">=":
      return low >= 0;
    case ">":
      return given.length === 3 ? low > 0 : !within(last);
    case "<":
      return low < 0;
    case "<=":
      return given.length === 3 ? low <= 0 : within(last);
    default:
      return exact();
  }
}

function comparator(version: Version, text: string): boolean | undefined {
  if (text === "" || text === "*" || text === "x") return true;
  const match = COMPARATOR.exec(text);
  if (!match) return undefined;
  const numbers = match.slice(2).filter((part) => part !== undefined);
  const wild = numbers.findIndex((part) => part === "x" || part === "*");
  const given = (wild < 0 ? numbers : numbers.slice(0, wild)).map(Number);
  return given.length === 0 ? true : test(version, match[1] ?? "=", given);
}

/** Whether `version` (x.y.z) is in `range`; undefined if either cannot be read. */
export function satisfies(version: string, range: string): boolean | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return undefined;
  const wanted = pad(match.slice(1).map(Number));
  const sets = range.split("||").map((set) => {
    const found = set.trim().replace(/(\^|~|>=|<=|>|<|=)\s+/g, "$1").split(/\s+/).map((text) => comparator(wanted, text));
    return found.includes(undefined) ? undefined : found.every(Boolean);
  });
  return sets.includes(undefined) ? undefined : sets.some(Boolean);
}
