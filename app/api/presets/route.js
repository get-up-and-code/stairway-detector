import { storageHandler } from "@/lib/storage/runtime.mjs";
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { presetStore as PresetStore } from '@/lib/storage/runtime.mjs';
import { PresetError } from '@/lib/settings-presets.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function handle(request) {
  try {
    const store = PresetStore(getCandleCache().db);
    if (request.method === 'GET') return Response.json({
      presets: await store.list()
    }, {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
    if (request.method === 'DELETE') {
      await store.remove(new URL(request.url).searchParams.get('id'));
      return Response.json({
        deleted: true
      });
    }
    const text = await request.text();
    if (text.length > 20000) throw new PresetError('Preset is too large.', 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new PresetError('Invalid preset request.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PresetError('Invalid preset request.');
    if (request.method === 'PUT' && !body.id) throw new PresetError('Select a preset to update.');
    if (request.method === 'POST' && 'id' in body) throw new PresetError('Use Update to replace a saved preset.');
    return Response.json({
      preset: await store.save(body)
    }, {
      status: request.method === 'POST' ? 201 : 200
    });
  } catch (error) {
    return Response.json({
      error: error instanceof PresetError ? error.message : 'Unable to access saved settings. Check the local database and Node runtime.'
    }, {
      status: error instanceof PresetError ? error.status : 500
    });
  }
}
export const GET = storageHandler(handle);
export const POST = storageHandler(handle);
export const PUT = storageHandler(handle);
export const DELETE = storageHandler(handle);
