import { runtimeRequire } from '../runtime.mjs';

// Read-only information_schema queries for MySQL/MariaDB (current database).
export async function readMysql(url, dataDir) {
  const mysql = runtimeRequire(dataDir, 'mysql2/promise');
  const conn = await mysql.createConnection({ uri: url, connectTimeout: 5000 });
  try {
    const [cols] = await conn.query(`
      SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, DATA_TYPE AS data_type, IS_NULLABLE AS is_nullable
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME, ORDINAL_POSITION`);
    const [fks] = await conn.query(`
      SELECT TABLE_NAME AS from_table, COLUMN_NAME AS from_column,
             REFERENCED_TABLE_NAME AS to_table, REFERENCED_COLUMN_NAME AS to_column
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`);
    const [views] = await conn.query(`
      SELECT TABLE_NAME AS name, VIEW_DEFINITION AS \`sql\` FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE()`);
    const [triggers] = await conn.query(`
      SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS \`table\`, ACTION_STATEMENT AS \`sql\`
      FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()`);
    const [procedures] = await conn.query(`
      SELECT ROUTINE_NAME AS name, ROUTINE_DEFINITION AS \`sql\` FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()`);
    const [unique] = await conn.query(`
      SELECT INDEX_NAME AS name, TABLE_NAME AS \`table\`, 'unique' AS kind,
             CONCAT('UNIQUE (', GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX), ')') AS \`sql\`
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
      GROUP BY TABLE_NAME, INDEX_NAME`);
    // Check constraints exist from MySQL 8.0.16 and in MariaDB; older servers have no such view.
    const checks = await conn.query(`
      SELECT c.CONSTRAINT_NAME AS name, t.TABLE_NAME AS \`table\`, 'check' AS kind, c.CHECK_CLAUSE AS \`sql\`
      FROM information_schema.CHECK_CONSTRAINTS c
      JOIN information_schema.TABLE_CONSTRAINTS t
        ON t.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND t.CONSTRAINT_NAME = c.CONSTRAINT_NAME
      WHERE c.CONSTRAINT_SCHEMA = DATABASE()`).then(([rows]) => rows, () => []);
    return { engine: 'mysql', columns: cols, fks, views, triggers, procedures, constraints: [...unique, ...checks] };
  } finally {
    await conn.end();
  }
}

// Catalog reader for MySQL / MariaDB: tables, columns, foreign keys, views, triggers, routines and
// unique/check rules straight from the database, read on every run.
export default {
  id: 'catalog-mysql',
  kind: 'catalog',
  detect: (ctx) => ({ applies: ctx.engine === 'mysql', why: `engine ${ctx.engine ?? 'unknown'}${ctx.engine === 'mysql' ? '' : ' is not mysql'}` }),
  read: (ctx) => readMysql(ctx.dbUrl, ctx.dataDir),
};
