/**
 * Kurzlebiger Speicher-Cache mit Obergrenze in Bytes und Ablaufzeit.
 * Reihenfolge der Map = Alter des letzten Schreibens; bei Platzmangel fliegen die aeltesten Eintraege.
 */
export class MessageCache<T> {
  private readonly entries = new Map<string, { value: T; bytes: number; at: number }>();
  private totalBytes = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get bytes(): number {
    return this.totalBytes;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.at >= this.ttlMs) {
      this.delete(key);
      return undefined;
    }
    return entry.value;
  }

  /** Legt einen Eintrag ab. Was allein groesser als die Obergrenze ist, wird nicht gespeichert. */
  set(key: string, value: T, bytes: number): void {
    this.delete(key);
    this.pruneExpired();
    if (bytes > this.maxBytes) return;
    while (this.totalBytes + bytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
    this.entries.set(key, { value, bytes, at: this.now() });
    this.totalBytes += bytes;
  }

  delete(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
  }

  deleteWhere(predicate: (key: string) => boolean): void {
    for (const key of [...this.entries.keys()]) {
      if (predicate(key)) this.delete(key);
    }
  }

  /** Liefert den Wert ohne Ablaufpruefung, z. B. um Flags nachzufuehren. */
  peek(key: string): T | undefined {
    return this.entries.get(key)?.value;
  }

  private pruneExpired(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (now - entry.at >= this.ttlMs) this.delete(key);
    }
  }
}
