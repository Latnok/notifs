import pg from "pg";

const { Pool } = pg;

export const createPool = (connectionString = process.env.DATABASE_URL): pg.Pool => {
  if (!connectionString) {
    throw new Error("DATABASE_URL is required");
  }

  return new Pool({ connectionString });
};

export type DatabasePool = pg.Pool;
export type DatabaseClient = pg.Pool | pg.PoolClient;
