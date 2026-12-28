import { runtimeRequire } from '../runtime.mjs';

// Read-only catalog queries for PostgreSQL (all non-system schemas).
export async function readPg(url, dataDir) {
  const { Client } = runtimeRequire(dataDir, 'pg');
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const cols = await client.query(`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_name, ordinal_position`);
    const fks = await client.query(`
      SELECT tc.table_name AS from_table, kcu.column_name AS from_column,
             ccu.table_name AS to_table, ccu.column_name AS to_column
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage ccu
        ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'`);
    const views = await client.query(`
      SELECT table_name AS name, view_definition AS sql FROM information_schema.views
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`);
    const matviews = await client.query('SELECT matviewname AS name, definition AS sql, true AS materialized FROM pg_matviews');
    const triggers = await client.query(`
      SELECT trigger_name AS name, event_object_table AS table, action_statement AS sql
      FROM information_schema.triggers`);
    // Functions and procedures of the project (not of extensions); a trigger function with the tables it runs on.
    const procedures = await client.query(`
      SELECT p.proname AS name, p.prosrc AS sql, p.prorettype = 'pg_catalog.trigger'::regtype AS trigger,
             ARRAY(SELECT c.relname::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                   WHERE t.tgfoid = p.oid AND NOT t.tgisinternal) AS tables
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND l.lanname IN ('sql', 'plpgsql')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`);
    // Unique and check rules, a partial unique index included.
    const constraints = await client.query(`
      SELECT i.relname AS name, t.relname AS table, 'unique' AS kind, pg_get_indexdef(x.indexrelid) AS sql
      FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_class t ON t.oid = x.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE x.indisunique AND NOT x.indisprimary AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      UNION ALL
      SELECT c.conname, t.relname, 'check', pg_get_constraintdef(c.oid)
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE c.contype IN ('c', 'x') AND n.nspname NOT IN ('pg_catalog', 'information_schema')`);
    return {
      engine: 'postgres',
      columns: cols.rows,
      fks: fks.rows,
      views: [...views.rows, ...matviews.rows],
      triggers: triggers.rows,
      procedures: procedures.rows,
      constraints: constraints.rows,
    };
  } finally {
    await client.end();
  }
}

// Catalog reader for PostgreSQL: tables, columns, foreign keys, views, triggers, functions and
// unique/check rules straight from the database, read on every run.
export default {
  id: 'catalog-postgres',
  kind: 'catalog',
  detect: (ctx) => ({ applies: ctx.engine === 'postgres', why: `engine ${ctx.engine ?? 'unknown'}${ctx.engine === 'postgres' ? '' : ' is not postgres'}` }),
  read: (ctx) => readPg(ctx.dbUrl, ctx.dataDir),
};
