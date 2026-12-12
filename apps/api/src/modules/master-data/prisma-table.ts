import { prisma, Prisma } from '@chikitsaalye/database';

type Delegate = {
  findMany(args?: unknown): Promise<Record<string, unknown>[]>;
  upsert(args: unknown): Promise<unknown>;
  createMany(args: unknown): Promise<unknown>;
};

/**
 * Thin persistence adapter that lets the master-data business rules work on plain
 * objects while every read and write goes to PostgreSQL.
 *
 * - Only real columns of the Prisma model are written (derived/view fields are ignored).
 * - Decimal columns are returned as JavaScript numbers to keep the API shape unchanged.
 *
 * Master catalogues are small (hundreds to low thousands of rows), so reading a whole
 * table per request is acceptable; add indexed queries here if a catalogue grows large.
 */
export class PrismaTable<T extends { id: string }> {
  private readonly columns: Set<string>;
  private readonly decimalColumns: string[];
  private readonly hasCreatedAt: boolean;

  constructor(private readonly modelName: Prisma.ModelName) {
    const model = Prisma.dmmf.datamodel.models.find((m) => m.name === modelName);
    if (!model) throw new Error(`Unknown Prisma model ${modelName}`);
    this.columns = new Set(model.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum').map((f) => f.name));
    this.decimalColumns = model.fields.filter((f) => f.type === 'Decimal').map((f) => f.name);
    this.hasCreatedAt = this.columns.has('createdAt');
  }

  private get delegate(): Delegate {
    const key = this.modelName.charAt(0).toLowerCase() + this.modelName.slice(1);
    return (prisma as unknown as Record<string, Delegate>)[key];
  }

  private toRow(obj: T): Record<string, unknown> {
    const row: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (this.columns.has(k) && v !== undefined) row[k] = v;
    }
    return row;
  }

  private fromRow(row: Record<string, unknown>): T {
    const out: Record<string, unknown> = { ...row };
    for (const col of this.decimalColumns) {
      const v = out[col];
      if (v !== null && v !== undefined) out[col] = Number(v);
    }
    return out as T;
  }

  async all(): Promise<T[]> {
    const rows = await this.delegate.findMany({
      orderBy: this.hasCreatedAt ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ id: 'asc' }],
    });
    return rows.map((r) => this.fromRow(r));
  }

  async save(obj: T): Promise<void> {
    const row = this.toRow(obj);
    const { id: _id, createdAt: _c, ...update } = row;
    await this.delegate.upsert({ where: { id: obj.id }, create: row, update });
  }

  /** Inserts reference rows that do not exist yet; never overwrites edits made by administrators. */
  async seed(items: T[]): Promise<void> {
    if (items.length === 0) return;
    await this.delegate.createMany({ data: items.map((i) => this.toRow(i)), skipDuplicates: true });
  }
}
