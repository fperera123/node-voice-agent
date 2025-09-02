import { createServer as createHttpServer } from 'http';
import { createServer as createHttpsServer } from 'https';
import { WebSocketServer } from 'ws';
import { createClient } from '@deepgram/sdk';
import * as dotenv from 'dotenv';
import * as fs from 'fs';

dotenv.config();

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;

if (!DEEPGRAM_API_KEY) {
  console.error('Please set your DEEPGRAM_API_KEY in the .env file');
  process.exit(1);
}

// Audio configuration - must match FreeSWITCH format
const AUDIO_CONFIG = {
  encoding: 'linear16' as const,
  sample_rate: 8000,
  channels: 1,
  bytes_per_sample: 2
};

const deepgram = createClient(DEEPGRAM_API_KEY);

// Create HTTP server for WebSocket upgrade (ngrok handles SSL termination)
const server = createHttpServer();

const wss = new WebSocketServer({ 
  server, 
  path: '/fs',
  perMessageDeflate: false  // Disable compression for audio streaming
});

// Connection state interface
interface ConnectionState {
  fsSocket: any;
  dgAgent: any;
  agentReady: boolean;
  startTime: number;
  keepAliveInterval?: NodeJS.Timeout;
}

// Track active connections
const connections = new Map<string, ConnectionState>();

wss.on('connection', async (fsSocket, req) => {
  const connectionId = `${req.socket.remoteAddress}:${req.socket.remotePort}:${Date.now()}`;
  console.log(`FreeSWITCH connection ${connectionId} established`);

  // Create Deepgram agent connection
  const dgAgent = deepgram.agent();
  
  const connectionState: ConnectionState = {
    fsSocket,
    dgAgent,
    agentReady: false,
    startTime: Date.now()
  };
  
  connections.set(connectionId, connectionState);

  // Setup Deepgram agent event handlers
  dgAgent.on('open', () => {
    console.log(`Deepgram agent connected for ${connectionId}`);
  });

  dgAgent.on('Welcome', (data: any) => {
    console.log(`Agent welcome for ${connectionId}:`, data);
    
    // Configure agent with audio settings matching FreeSWITCH (v1 API format)
    dgAgent.configure({
      audio: {
        input: {
          encoding: AUDIO_CONFIG.encoding,
          sample_rate: AUDIO_CONFIG.sample_rate
        },
        output: {
          encoding: AUDIO_CONFIG.encoding,
          container: 'none',
          sample_rate: AUDIO_CONFIG.sample_rate
        }
      },
      agent: {
        listen: {
          provider: {
            type: 'deepgram',
            model: 'nova-3'
          }
        },
        think: {
          provider: {
            type: 'open_ai',
            model: 'gpt-4o-mini'
          },
          prompt: 'You are a friendly AI assistant for our phone system. Keep responses brief and natural since this is a phone conversation.'
        },
        speak: {
          provider: {
            type: 'deepgram',
            model: 'aura-asteria-en'
          }
        }
      }
    });
    
    // connectionState.agentReady = true;
    console.log(`Agent ready for ${connectionId}`);
  });

  dgAgent.on('SettingsApplied', (data: any) => {
    console.log(`Settings applied for ${connectionId}:`, data);
    connectionState.agentReady = true;
    console.log(`Agent ready for ${connectionId}`);
    
    // Start keep-alive mechanism for the agent connection (v1 API)
    connectionState.keepAliveInterval = setInterval(() => {
      try {
        dgAgent.keepAlive();
        console.log(`Sent keep-alive to agent ${connectionId}`);
      } catch (error) {
        console.error(`Error sending keep-alive to agent ${connectionId}:`, error);
      }
    }, 8000);
  });

  // Forward agent audio back to FreeSWITCH
  dgAgent.on('audio', (audioBuffer: Buffer) => {
    if (fsSocket.readyState === fsSocket.OPEN) {
      try {
        fsSocket.send(audioBuffer, { binary: true });
        // Reduced logging - only log every 10th packet to avoid spam
        if (Math.random() < 0.1) {
          // console.log(`Sent ${audioBuffer.length} bytes audio to FS ${connectionId}`);
        }
      } catch (error) {
        console.error(`Error sending audio to FS ${connectionId}:`, error);
      }
    }
  });

  dgAgent.on('userStartedSpeaking', () => {
    console.log(`User started speaking ${connectionId}`);
  });

  dgAgent.on('agentStartedSpeaking', (data: any) => {
    console.log(`Agent started speaking ${connectionId}, latency: ${data?.total_latency}ms`);
  });

  dgAgent.on('conversationText', (message: { role: string; content: string }) => {
    console.log(`${connectionId} - ${message.role}: ${message.content}`);
  });

  dgAgent.on('error', (error: Error) => {
    console.error(`Agent error for ${connectionId}:`, error);
  });

  dgAgent.on('close', () => {
    console.log(`Agent connection closed for ${connectionId}`);
    
    // Clean up keep-alive interval
    if (connectionState.keepAliveInterval) {
      clearInterval(connectionState.keepAliveInterval);
      console.log(`Cleared keep-alive interval for ${connectionId}`);
    }
    
    if (fsSocket.readyState === fsSocket.OPEN) {
      fsSocket.close();
    }
  });

  // Handle incoming audio from FreeSWITCH
  fsSocket.on('message', (audioData: Buffer) => {
    if (audioData.length === 0) return; // drop empties
    if (!connectionState.agentReady) {
      console.log('Holding audio, agent not ready');
      return;
    };
  

    // Validate frame size (should be multiples of bytes_per_sample)
    if (audioData.length % AUDIO_CONFIG.bytes_per_sample !== 0) {
      console.warn(`Invalid frame size from FS ${connectionId}: ${audioData.length} bytes`);
      return;
    }

    try {
      // Convert Buffer to ArrayBuffer for Deepgram SDK compatibility
      const arrayBuffer = audioData.buffer.slice(audioData.byteOffset, audioData.byteOffset + audioData.byteLength);
      dgAgent.send(arrayBuffer);
      // Reduced logging - only log every 20th packet to avoid spam
      if (Math.random() < 0.05) {
        // console.log(`Forwarded ${audioData.length} bytes audio to agent ${connectionId}`);
      }
    } catch (error) {
      console.error(`Error forwarding audio to agent ${connectionId}:`, error);
    }
  });

  fsSocket.on('close', (code: number, reason: Buffer) => {
    console.log(`FS closed ${connectionId}: code=${code}, reason=${reason.toString()}`);
    
    // Clean up keep-alive interval
    if (connectionState.keepAliveInterval) {
      clearInterval(connectionState.keepAliveInterval);
      console.log(`Cleared keep-alive interval for ${connectionId}`);
    }
    
    // Clean up agent connection
    if (dgAgent) {
      dgAgent.disconnect();
    }
    
    connections.delete(connectionId);
    console.log(`Cleaned up connection ${connectionId}`);
  });

  fsSocket.on('error', (error: Error) => {
    console.error(`FreeSWITCH WebSocket error ${connectionId}:`, error);
  });

  // Send ping periodically to keep connection alive
  const pingInterval = setInterval(() => {
    if (fsSocket.readyState === fsSocket.OPEN) {
      fsSocket.ping();
    } else {
      clearInterval(pingInterval);
    }
  }, 30000); // 30 seconds
});

// Health check endpoint
server.on('request', (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      connections: connections.size,
      uptime: process.uptime()
    }));
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

const PORT = process.env.BRIDGE_PORT || 7443;

server.listen(PORT, () => {
  console.log(`FreeSWITCH bridge server listening on port ${PORT}`);
  console.log(`WebSocket endpoint: ws://localhost:${PORT}/fs`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`Audio format: ${AUDIO_CONFIG.encoding} ${AUDIO_CONFIG.sample_rate}Hz ${AUDIO_CONFIG.channels}ch`);
});

// Graceful shutdown
function shutdown() {
  console.log('\nShutting down bridge server...');
  
  // Close all connections
  connections.forEach((conn, id) => {
    console.log(`Closing connection ${id}`);
    if (conn.dgAgent) conn.dgAgent.disconnect();
    if (conn.fsSocket?.readyState === conn.fsSocket?.OPEN) conn.fsSocket.close();
  });
  
  connections.clear();
  
  server.close(() => {
    console.log('Bridge server shutdown complete');
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export default server;