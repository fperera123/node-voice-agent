import { createServer } from 'http';
import { readFileSync, existsSync, readdirSync, statSync, unlinkSync } from 'fs';
import { join, extname } from 'path';
import { URL } from 'url';

const PORT = process.env.PORT || 8000;
const PUBLIC_DIR = join(__dirname, 'public');
const AUDIO_LOGS_DIR = join(process.cwd(), 'tmp', 'audio_logs');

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
  '.eot': 'application/vnd.ms-fontobject',
  '.wav': 'audio/wav'
};

// API handler functions
function handleAudioLogsAPI(req: any, res: any) {
  try {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    // Check if audio logs directory exists
    if (!existsSync(AUDIO_LOGS_DIR)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }

    // Get all WAV files
    const files = readdirSync(AUDIO_LOGS_DIR)
      .filter(filename => filename.endsWith('.wav'))
      .map(filename => {
        const filePath = join(AUDIO_LOGS_DIR, filename);
        const stats = statSync(filePath);
        return {
          name: filename,
          size: stats.size,
          modified: stats.mtime.getTime()
        };
      })
      .sort((a, b) => b.modified - a.modified); // Sort by modification time (newest first)

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(files));
  } catch (error) {
    console.error('Error handling audio logs API:', error);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal server error' }));
  }
}

function handleAudioFileDownload(req: any, res: any, filename: string) {
  try {
    const filePath = join(AUDIO_LOGS_DIR, filename);
    
    // Security check: ensure the file is within the audio logs directory
    if (!filePath.startsWith(AUDIO_LOGS_DIR) || !filename.endsWith('.wav')) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('File not found');
      return;
    }

    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('File not found');
      return;
    }

    const fileContent = readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    res.end(fileContent);
  } catch (error) {
    console.error('Error handling audio file download:', error);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal server error');
  }
}

function handleDeleteAudioFile(req: any, res: any, filename: string) {
  try {
    if (req.method !== 'DELETE') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const filePath = join(AUDIO_LOGS_DIR, filename);
    
    // Security check: ensure the file is within the audio logs directory
    if (!filePath.startsWith(AUDIO_LOGS_DIR) || !filename.endsWith('.wav')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'File not found' }));
      return;
    }

    if (!existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'File not found' }));
      return;
    }

    unlinkSync(filePath);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, message: 'File deleted successfully' }));
  } catch (error) {
    console.error('Error handling audio file deletion:', error);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal server error' }));
  }
}

const server = createServer((req, res) => {
  try {
    // Parse the URL
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    let pathname = url.pathname;
    
    // Handle API routes first
    if (pathname === '/api/audio-logs') {
      handleAudioLogsAPI(req, res);
      return;
    } else if (pathname.startsWith('/api/audio-logs/')) {
      const filename = pathname.split('/').pop();
      if (req.method === 'DELETE' && filename) {
        handleDeleteAudioFile(req, res, filename);
        return;
      }
    } else if (pathname.startsWith('/tmp/audio_logs/')) {
      const filename = pathname.split('/').pop();
      if (filename) {
        handleAudioFileDownload(req, res, filename);
        return;
      }
    }
    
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
  console.log(`📡 API endpoints:`);
  console.log(`   - GET /api/audio-logs (List audio files)`);
  console.log(`   - GET /tmp/audio_logs/{filename} (Download audio file)`);
  console.log(`   - DELETE /api/audio-logs/{filename} (Delete audio file)`);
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
