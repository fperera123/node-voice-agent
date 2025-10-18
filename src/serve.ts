import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { URL } from 'url';

const PORT = process.env.PORT || 8000;
const PUBLIC_DIR = join(__dirname, 'public');

// MIME types for different file extensions
const mimeTypes: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject'
};

const server = createServer((req, res) => {
  try {
    // Parse the URL
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    let pathname = url.pathname;
    
    // Handle specific routes
    if (pathname === '/freeswitch') {
      pathname = '/freeswitch-v1.html';
    } else if (pathname === '/audio-logs') {
      pathname = '/audio-logs.html';
    } else if (pathname === '/') {
      pathname = '/freeswitch-v1.html';
    }
    
    // Remove leading slash and construct file path
    const filePath = join(PUBLIC_DIR, pathname.substring(1));
    
    // Security check: ensure the file is within the public directory
    const resolvedPath = join(PUBLIC_DIR, pathname.substring(1));
    if (!resolvedPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    
    // Check if file exists
    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>404 - File Not Found</title>
          <style>
            body { font-family: Arial, sans-serif; text-align: center; padding: 50px; }
            h1 { color: #e74c3c; }
          </style>
        </head>
        <body>
          <h1>404 - File Not Found</h1>
          <p>The requested file "${pathname}" was not found.</p>
          <p>Available routes:</p>
          <ul>
            <li><a href="/freeswitch">FreeSWITCH Voice Agent</a></li>
            <li><a href="/audio-logs">Audio Logs</a></li>
          </ul>
        </body>
        </html>
      `);
      return;
    }
    
    // Read the file
    const fileContent = readFileSync(filePath);
    const ext = extname(filePath);
    const contentType = mimeTypes[ext] || 'text/plain';
    
    // Set headers
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    
    res.end(fileContent);
    
  } catch (error) {
    console.error('Server error:', error);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, () => {
  console.log(`🚀 HTTP Server running on http://localhost:${PORT}`);
  console.log(`📁 Serving files from: ${PUBLIC_DIR}`);
  console.log(`📄 Available routes:`);
  console.log(`   - http://localhost:${PORT}/freeswitch (FreeSWITCH Voice Agent)`);
  console.log(`   - http://localhost:${PORT}/audio-logs (Audio Logs)`);
  console.log(`\n💡 Press Ctrl+C to stop the server`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down server...');
  server.close(() => {
    console.log('✅ Server stopped');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down server...');
  server.close(() => {
    console.log('✅ Server stopped');
    process.exit(0);
  });
});
