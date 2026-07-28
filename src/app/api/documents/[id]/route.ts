/**
 * Downloading a file.
 *
 * A route handler rather than a server action: this returns bytes to the
 * browser, and CLAUDE.md §5 puts anything crossing that boundary here. The
 * access rule and the checksum check live in the document service — a
 * confidential file stays invisible to a role not listed on it even though this
 * handler knows nothing about either.
 */
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { downloadDocument } from '@/modules/platform/document/api';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const actor = await getCurrentActor();
  if (isErr(actor)) return new Response(actor.error.message, { status: 401 });

  const result = await downloadDocument(actor.data, id);
  if (isErr(result)) {
    const status =
      result.error.code === 'NOT_FOUND' ? 404 : result.error.code === 'PERMISSION_DENIED' ? 403 : 500;
    return new Response(result.error.message, { status });
  }

  return new Response(new Uint8Array(result.data.bytes), {
    headers: {
      'Content-Type': result.data.view.mimeType,
      // `inline` so a PDF opens in the browser during a demo rather than
      // landing in a downloads folder nobody has open.
      'Content-Disposition': `inline; filename="${encodeURIComponent(result.data.view.fileName)}"`,
      'Content-Length': String(result.data.bytes.byteLength),
      'Cache-Control': 'private, no-store',
    },
  });
}
