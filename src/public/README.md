# Public HTML Files

This directory contains HTML files that can be served by the HTTP server.

## Available Files

- **freeswitch-v1.html** - FreeSWITCH Voice Agent interface
- **audio-logs.html** - Audio logging interface

## Serving the Files

### Using npm/pnpm scripts:

```bash
# Start the HTTP server
npm run serve
# or
pnpm serve

# Start with auto-reload (development)
npm run serve:dev
# or
pnpm serve:dev
```

### Direct execution:

```bash
# Using ts-node
npx ts-node src/serve.ts

# Using node (after building)
npm run build
node dist/serve.js
```

## Server Features

- **Port**: 3000 (configurable via PORT environment variable)
- **Directory**: Serves files from `/src/public`
- **MIME Types**: Automatically detects and serves correct content types
- **Security**: Path traversal protection
- **404 Handling**: Custom 404 page with available file listings
- **Caching**: Disabled for development (no-cache headers)

## Accessing Files

Once the server is running, you can access:

- http://localhost:8000/ (defaults to freeswitch-v1.html)
- http://localhost:8000/freeswitch (FreeSWITCH Voice Agent)
- http://localhost:8000/audio-logs (Audio Logs)

## Environment Variables

- `PORT` - Server port (default: 8000)

## Stopping the Server

Press `Ctrl+C` to gracefully stop the server.
