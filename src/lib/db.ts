import mongoose from "mongoose";
import { getServerEnv } from "./env";

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var __devsyncMongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = globalThis.__devsyncMongooseCache ?? {
  conn: null,
  promise: null,
};

globalThis.__devsyncMongooseCache = cached;

export async function connectToDatabase(): Promise<typeof mongoose> {
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  const { MONGODB_URI } = getServerEnv();
  if (!MONGODB_URI) {
    throw new Error(
      "MONGODB_URI is not configured. Add it to .env.local before using database features."
    );
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(MONGODB_URI, {
        bufferCommands: false,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        connectTimeoutMS: 5000,
        maxPoolSize: 20,
        minPoolSize: 2,
        maxIdleTimeMS: 30000,
      })
      .catch((error) => {
        cached.promise = null;
        throw error;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export async function checkDatabaseConnection(): Promise<{
  connected: boolean;
  error?: string;
}> {
  const { MONGODB_URI } = getServerEnv();
  if (!MONGODB_URI) {
    return { connected: false, error: "MONGODB_URI not configured" };
  }

  try {
    const conn = await connectToDatabase();
    if (conn.connection.readyState !== 1 || !conn.connection.db) {
      return { connected: false, error: "Database not ready" };
    }
    await conn.connection.db.admin().ping();
    return { connected: true };
  } catch (error) {
    return {
      connected: false,
      error: error instanceof Error ? error.message : "Database ping failed",
    };
  }
}
