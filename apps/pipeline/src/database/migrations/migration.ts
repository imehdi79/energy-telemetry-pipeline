/** All statements of a migration run in one transaction, together with the entry that records it. */
export interface Migration {
  id: number;
  name: string;
  statements: readonly string[];
}
