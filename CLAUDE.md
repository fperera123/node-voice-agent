# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

- **Build**: `npm run build` - Compiles TypeScript to JavaScript in `/dist`
- **Start**: `npm start` - Runs the compiled application from dist/index.js
- **Development**: `npm run dev` - Runs with ts-node-dev for auto-restart on changes
- **Test**: `npm test` - Runs Jest test suite

## Architecture Overview

This is a Node.js Voice Agent application using Deepgram's Voice Agent API. The architecture consists of:

### Core Components

- **Main Server** (`src/index.ts`): HTTP server that serves a static HTML page and WebSocket server for browser-agent communication
- **Deepgram Integration**: Uses `@deepgram/sdk` for voice agent functionality with real-time audio streaming
- **WebSocket Proxy**: Acts as a bridge between browser clients and Deepgram's Voice Agent API
- **Static Frontend** (`static/index.html`): Basic HTML page for microphone access and audio playback

### Application Flow

1. HTTP server serves static HTML at `http://localhost:3000`
2. Browser connects via WebSocket to establish real-time communication
3. WebSocket connection triggers Deepgram Agent creation with configuration:
   - Audio: 24kHz linear16 encoding for input/output
   - Listen: Nova-3 model for speech recognition
   - Think: GPT-4o-mini for conversation logic
   - Speak: Aura-2-Thalia voice model
4. Audio flows: Browser → WebSocket → Deepgram Agent → WebSocket → Browser

### Configuration Requirements

- **Environment**: Copy `sample.env` to `.env` and add `DEEPGRAM_API_KEY`
- **Audio Settings**: Fixed at 24kHz sample rate, linear16 encoding
- **Agent Personality**: Configured for friendly, concise responses (120 char limit)

### Key Event Handlers

The application handles these Deepgram Agent events:
- `Welcome`: Triggers agent configuration
- `ConversationText`: Logs conversation for debugging
- `Audio`: Streams audio data to browser
- Connection lifecycle events (Open, Close, Error)

### Testing

- Jest configuration with ts-jest preset
- Mocked Deepgram SDK for unit tests
- Tests cover server startup, WebSocket connections, and agent integration