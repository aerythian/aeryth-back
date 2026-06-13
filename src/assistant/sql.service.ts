import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Exécuteur SQL EN LECTURE SEULE pour l'agent "parle à tes données".
 * Défense en profondeur:
 *  - n'accepte qu'un SELECT / WITH unique (pas de point-virgule multiple),
 *  - blocklist de mots-clés d'écriture / DDL / accès fichiers,
 *  - transaction READ ONLY + statement_timeout + LIMIT forcé,
 *  - rollback systématique (rien n'est jamais committé).
 * Le LLM génère la requête; ce garde-fou empêche tout effet de bord.
 */
@Injectable()
export class SqlService {
  private readonly logger = new Logger(SqlService.name);

  // Mots-clés interdits (écriture, DDL, accès système). Recherche par limite de mot.
  private static readonly BLOCKED =
    /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|merge|call|do|vacuum|reindex|cluster|comment|set|begin|commit|rollback|listen|notify|lock|prepare|execute|dblink|pg_sleep|pg_read_file|pg_ls_dir|lo_import|lo_export)\b/i;

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async runReadOnly(
    sql: string,
    maxRows = 200,
  ): Promise<{ sql: string; rowCount: number; rows: Record<string, unknown>[] }> {
    const clean = (sql ?? '').trim().replace(/;+\s*$/, '');
    if (!clean) throw new Error('empty query');
    if (!/^(select|with)\b/i.test(clean)) throw new Error('only SELECT / WITH queries are allowed');
    if (clean.includes(';')) throw new Error('multiple statements are not allowed');
    if (SqlService.BLOCKED.test(clean)) throw new Error('write / DDL / system keywords are not allowed');

    const limited = /\blimit\b/i.test(clean) ? clean : `${clean} LIMIT ${maxRows}`;

    const runner = this.ds.createQueryRunner();
    try {
      await runner.connect();
      await runner.startTransaction();
      await runner.query('SET TRANSACTION READ ONLY');
      await runner.query("SET LOCAL statement_timeout = '5000'");
      const rows = (await runner.query(limited)) as Record<string, unknown>[];
      await runner.rollbackTransaction(); // lecture seule: on annule toujours
      const trimmed = rows.slice(0, maxRows);
      this.logger.log(`run_sql ok rows=${rows.length} :: ${limited.slice(0, 160)}`);
      return { sql: limited, rowCount: rows.length, rows: trimmed };
    } catch (err) {
      try {
        await runner.rollbackTransaction();
      } catch {
        /* déjà rollback / pas de tx */
      }
      throw err;
    } finally {
      await runner.release();
    }
  }
}
