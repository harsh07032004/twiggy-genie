import { errorResponse, getCtx } from "@/lib/http";
import { handleMcp } from "@/mcp/http";

export const dynamic = "force-dynamic";

async function handler(request: Request): Promise<Response> {
  try {
    return await handleMcp(await getCtx(), request);
  } catch (error) {
    return errorResponse(error);
  }
}

export { handler as DELETE, handler as GET, handler as OPTIONS, handler as POST };
