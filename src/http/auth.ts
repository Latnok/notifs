import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

const publicPathPrefixes = ["/health", "/docs"];

export const registerApiKeyAuth = async (app: FastifyInstance<any, any, any, any>, apiKey: string): Promise<void> => {
  app.addHook("preHandler", async (request, reply) => {
    if (isPublicPath(request.url)) {
      return;
    }

    const providedKey = readApiKey(request);
    if (providedKey !== apiKey) {
      return unauthorized(reply);
    }
  });
};

const isPublicPath = (url: string): boolean => {
  const path = url.split("?")[0] ?? url;
  return publicPathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
};

const readApiKey = (request: FastifyRequest): string | undefined => {
  const value = request.headers["x-api-key"];
  return Array.isArray(value) ? value[0] : value;
};

const unauthorized = (reply: FastifyReply) =>
  reply.code(401).send({
    statusCode: 401,
    error: "Unauthorized",
    message: "missing or invalid api key"
  });
