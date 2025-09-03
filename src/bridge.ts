import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { createClient, AgentEvents } from '@deepgram/sdk';
import * as dotenv from 'dotenv';

dotenv.config();

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;

if (!DEEPGRAM_API_KEY) {
  console.error('Please set your DEEPGRAM_API_KEY in the .env file');
  process.exit(1);
}

// Audio configuration - must match FreeSWITCH call codec (8kHz PCMU)
const AUDIO_CONFIG = {
  encoding: 'linear16' as const,
  sample_rate: 8000,  // Match FreeSWITCH codec rate
  channels: 1,
  bytes_per_sample: 2
};

// Configurable audio buffer duration (in milliseconds)
// Change this value to adjust buffer size: 20ms, 40ms, 60ms, etc.
const AUDIO_BUFFER_DURATION_MS = 1000;

const deepgram = createClient(DEEPGRAM_API_KEY);

// Create HTTP server for WebSocket upgrade
const server = createServer();
const wss = new WebSocketServer({ 
  server, 
  path: '/fs',
  perMessageDeflate: false  // Disable compression for audio streaming
});

// Audio buffering configuration - calculated based on configurable duration
const AUDIO_BUFFER_CONFIG = {
  duration_ms: AUDIO_BUFFER_DURATION_MS,
  // Calculate buffer size: sample_rate * (duration_ms/1000) * bytes_per_sample * channels
  target_buffer_size: Math.floor(AUDIO_CONFIG.sample_rate * (AUDIO_BUFFER_DURATION_MS / 1000) * AUDIO_CONFIG.bytes_per_sample * AUDIO_CONFIG.channels)
};

// Track active connections
const connections = new Map<string, {
  fsSocket: any;
  dgAgent: any;
  agentReady: boolean;
  startTime: number;
  audioBuffer: Buffer;
}>();

wss.on('connection', async (fsSocket, req) => {
  const connectionId = `${req.socket.remoteAddress}:${req.socket.remotePort}:${Date.now()}`;
  console.log(`\n=== NEW CONNECTION ===`);
  console.log(`FreeSWITCH connection ${connectionId} established`);
  console.log(`Request URL: ${req.url}`);
  console.log(`Request headers:`, req.headers);
  console.log(`========================\n`);

  // Create Deepgram agent connection
  const dgAgent = deepgram.agent();
  
  const connectionState = {
    fsSocket,
    dgAgent,
    agentReady: false,
    startTime: Date.now(),
    audioBuffer: Buffer.alloc(0)
  };
  
  connections.set(connectionId, connectionState);

  // Setup Deepgram agent event handlers
  dgAgent.on(AgentEvents.Open, () => {
    console.log(`Deepgram agent connected for ${connectionId}`);
  });

  dgAgent.on('Welcome', (data: any) => {
    console.log(`🚀 Agent ready for conversation`);
    
    // Configure agent with audio settings matching FreeSWITCH
    dgAgent.configure({
      audio: {
        input: {
          encoding: AUDIO_CONFIG.encoding,
          sample_rate: AUDIO_CONFIG.sample_rate
        },
        output: {
          encoding: AUDIO_CONFIG.encoding,
          sample_rate: AUDIO_CONFIG.sample_rate,
          container: 'none'
        }
      },
      agent: {
        language: 'en',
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
            model: 'aura-2-thalia-en'
          }
        },
        greeting: 'Hello! How can I help you today?'
      }
    });
    
    connectionState.agentReady = true;
    console.log(`Agent ready for ${connectionId}`);
  });

  dgAgent.on('SettingsApplied', (data: any) => {
    console.log(`⚙️  Agent configuration applied`);
  });

  // Send Deepgram audio responses to FreeSWITCH in 20ms chunks
  dgAgent.on(AgentEvents.Audio, (audioBuffer: Buffer) => {
    if (fsSocket.readyState === fsSocket.OPEN) {
      try {
        console.log(`🔊 Deepgram audio received: ${audioBuffer.length} bytes`);
        
        // Add new audio data to the connection's buffer
        connectionState.audioBuffer = Buffer.concat([connectionState.audioBuffer, audioBuffer]);
        
        // Send audio in configured duration chunks
        while (connectionState.audioBuffer.length >= AUDIO_BUFFER_CONFIG.target_buffer_size) {
          // Extract exactly the configured duration worth of audio
          const chunkToSend = connectionState.audioBuffer.subarray(0, AUDIO_BUFFER_CONFIG.target_buffer_size);
          
          // Remove sent chunk from buffer
          connectionState.audioBuffer = connectionState.audioBuffer.subarray(AUDIO_BUFFER_CONFIG.target_buffer_size);
          
          console.log(`🔊 Sending ${AUDIO_BUFFER_CONFIG.duration_ms}ms audio chunk: ${chunkToSend.length} bytes`);
          
          const audioResponse = {
            type: "streamAudio",
            data: {
              audioDataType: "raw",
              sampleRate: AUDIO_CONFIG.sample_rate,
              audioData: chunkToSend.toString('base64')
            }
          };
          
          fsSocket.send(JSON.stringify(audioResponse));
        }
        
      } catch (error) {
        console.error(`Error sending Deepgram audio to FS ${connectionId}:`, error);
      }
    }
  });

  dgAgent.on(AgentEvents.UserStartedSpeaking, () => {
    console.log(`🎤 User started speaking...`);
  });

  dgAgent.on(AgentEvents.AgentThinking, () => {
    console.log(`🔇 User stopped speaking, agent is thinking...`);
  });

  dgAgent.on(AgentEvents.ConversationText, (message: { role: string; content: string }) => {
    const timestamp = new Date().toISOString().split('T')[1].split('.')[0];
    const roleIcon = message.role === 'user' ? '👤' : '🤖';
    console.log(`\n[${timestamp}] ${roleIcon} ${message.role.toUpperCase()}: ${message.content}`);
  });

  dgAgent.on(AgentEvents.AgentStartedSpeaking, () => {
    console.log(`🤖 Agent is responding...`);
  });

  dgAgent.on(AgentEvents.AgentAudioDone, () => {
    console.log(`✅ Agent finished speaking\n`);
    
    // Send any remaining buffered audio when agent finishes speaking
    if (connectionState.audioBuffer.length > 0 && fsSocket.readyState === fsSocket.OPEN) {
      console.log(`🔊 Sending final audio chunk: ${connectionState.audioBuffer.length} bytes`);
      
      const audioResponse = {
        type: "streamAudio",
        data: {
          audioDataType: "raw",
          sampleRate: AUDIO_CONFIG.sample_rate,
          audioData: connectionState.audioBuffer.toString('base64')
        }
      };
      
      fsSocket.send(JSON.stringify(audioResponse));
      connectionState.audioBuffer = Buffer.alloc(0); // Clear buffer
    }
  });

  dgAgent.on(AgentEvents.Error, (error: Error) => {
    console.error(`Agent error for ${connectionId}:`, error);
  });

  dgAgent.on(AgentEvents.Close, () => {
    console.log(`Agent connection closed for ${connectionId}`);
    if (fsSocket.readyState === fsSocket.OPEN) {
      fsSocket.close();
    }
  });

  // Handle incoming audio from FreeSWITCH
  fsSocket.on('message', (audioData: Buffer) => {
    if (!connectionState.agentReady) {
      return;
    }

    // Validate frame size (should be multiples of bytes_per_sample)
    if (audioData.length % AUDIO_CONFIG.bytes_per_sample !== 0) {
      console.warn(`⚠️  Invalid frame size: ${audioData.length} bytes`);
      return;
    }

    try {
      // Convert Buffer to ArrayBuffer for Deepgram SDK compatibility
      const arrayBuffer = audioData.buffer.slice(audioData.byteOffset, audioData.byteOffset + audioData.byteLength);
      dgAgent.send(arrayBuffer);
    } catch (error) {
      console.error(`❌ Error forwarding audio to agent:`, error);
    }
  });

  fsSocket.on('close', (code: number, reason: string) => {
    console.log(`FreeSWITCH connection closed ${connectionId}: ${code} ${reason}`);
    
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
  console.log(`Audio buffer: ${AUDIO_BUFFER_CONFIG.duration_ms}ms chunks (${AUDIO_BUFFER_CONFIG.target_buffer_size} bytes)`);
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