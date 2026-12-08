import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { z, ZodRawShape } from 'zod';
import logger from '@/configs/logger.config';

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
export const ADDITIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
export const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

/** A failure whose message is safe and useful to show to the agent. */
export class McpInputError extends Error {
  readonly status = 422;
}

type ToolOutput = { text: string; data?: unknown };
type ToolDef<Shape extends ZodRawShape> = {
  description: string;
  input: Shape;
  annotations: ToolAnnotations;
  errorPrefix: string;
};

/** Domain errors carry a 4xx status; anything else (SQL, network, bugs) is logged and hidden from the agent. */
export function publicErrorMessage(err: unknown, context: string): string {
  const status = err instanceof Error ? (err as { status?: unknown }).status : undefined;
  if (err instanceof Error && typeof status === 'number' && status >= 400 && status < 500) return err.message;
  logger.error('mcp %s failed: %s', context, err instanceof Error ? (err.stack ?? err.message) : String(err));
  return 'Lỗi hệ thống, vui lòng thử lại sau.';
}

/** Mutations are written to the log with the acting staff id so admin changes made through MCP stay traceable. */
export function toolRegistrar(server: McpServer, actorId: string) {
  return function addTool<Shape extends ZodRawShape>(
    name: string,
    def: ToolDef<Shape>,
    run: (args: z.infer<z.ZodObject<Shape>>) => Promise<ToolOutput>
  ) {
    const mutates = def.annotations.readOnlyHint !== true;
    server.registerTool(
      name,
      { description: def.description, inputSchema: def.input, annotations: def.annotations },
      (async (args: z.infer<z.ZodObject<Shape>>) => {
        const target = typeof (args as { id?: unknown }).id === 'string' ? (args as { id: string }).id : '-';
        try {
          const { text, data } = await run(args);
          if (mutates) logger.info('mcp %s by %s (target %s)', name, actorId, target);
          const content = [{ type: 'text' as const, text }];
          if (data !== undefined) content.push({ type: 'text', text: JSON.stringify(data) });
          return { content };
        } catch (err: unknown) {
          const message = publicErrorMessage(err, `${name} by ${actorId}`);
          return { isError: true, content: [{ type: 'text' as const, text: `${def.errorPrefix}: ${message}` }] };
        }
        // The SDK cannot relate a generic Shape to its own inferred callback args; `run` keeps the typing.
      }) as never
    );
  };
}

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short'
});
export const formatDate = (value: Date | string | null | undefined) =>
  value ? dateFormat.format(new Date(value)) : '—';

/** Keeps user-submitted text inside one Markdown blockquote so it cannot break out of the surrounding layout. */
export const quote = (text: string, indent = '') => `${indent}> ${text.replace(/\r?\n/g, `\n${indent}> `)}`;
