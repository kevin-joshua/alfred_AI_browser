# Alfred V2

Alfred V2 is an AI-powered personal assistant that helps with email, calendar, and chat interactions.

## Project Structure

```
src/
├── main.ts                  # Application entry point
├── app.module.ts           # Root module
│
├── common/                 # Shared utilities
│   ├── decorators/
│   ├── filters/
│   └── utils/
│
├── core/                   # External APIs and config
│   ├── openai/            # LLM services
│   ├── gmail/             # Gmail API integration
│   ├── calendar/          # Google Calendar integration
│   └── config/            # App config (env vars, etc.)
│
├── ai/                    # AI logic
│   ├── ai.module.ts
│   ├── ai.service.ts
│   ├── prompts/          # Reusable prompt templates (chat.txt, email.txt, calendar.txt, intent.txt)
│   └── intent-detector.ts # Classifies user intent (modular, prompt-driven)
│
├── automations/          # User-facing task handlers
│   ├── automations.module.ts
│   ├── email.service.ts   # Handles sending emails
│   ├── calendar.service.ts # Handles event creation
│   ├── chat.service.ts    # Handles chat responses
│   └── registry.ts        # Maps intent → service (modular intent routing)
│
├── intent/               # Intent routing logic
│   ├── intent.module.ts
│   └── intent.service.ts  # Dispatches intent to automation
│
├── history/             # Manages conversation context
│   ├── history.module.ts
│   └── history.service.ts
│
├── auth/                # OAuth / token handling
│   ├── auth.module.ts
│   ├── auth.service.ts
│   └── auth.controller.ts
│
└── interfaces/          # Shared interfaces & types
    └── intent.interface.ts
```

## Setup

1. Install dependencies:
```bash
npm install
```

2. Create a `.env` file with the following variables:
```
PORT=8000
OPENAI_API_KEY=your_openai_api_key
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=your_redirect_uri
```

3. Run the development server:
```bash
npm run start:dev
```

## How to Make Changes

### 1. Add or Update Intents
- **Prompt-driven:** Edit `src/ai/prompts/intent.txt` to add new intent types or change classification logic.
- **Types:** Update `src/interfaces/intent.interface.ts` to add new `IntentType` values.
- **Handlers:** Implement a new service in `src/automations/` for the new intent.
- **Registry:** Map the new intent type to its handler in `src/automations/registry.ts`.
- **Intent Detection:** The system will automatically use the updated prompt for detection.

### 2. Add New Automation Features
- Create a new service in `src/automations/` (e.g., `reminder.service.ts`).
- Add the service to `automations.module.ts` and `registry.ts`.
- Update the intent prompt and types as above.

### 3. Update AI Prompts
- All LLM prompt templates are in `src/ai/prompts/` (e.g., `chat.txt`, `email.txt`, `calendar.txt`, `intent.txt`).
- Edit these files to change the assistant's behavior, output format, or add new instructions.

### 4. Add/Update API Endpoints
- Add controllers in the relevant module (e.g., `auth.controller.ts`, or create `automations.controller.ts`).
- Use dependency injection to access services.

### 5. Add Shared Utilities
- Place reusable code in `src/common/utils/`, `decorators/`, or `filters/`.
- Import and use in any module as needed.

### 6. Add/Update OAuth Providers
- Extend `auth/` with new provider logic.
- Add new environment variables as needed.

## Best Practices for Codebase Handling

- **Modularity:** Each feature (AI, automations, intent, auth, etc.) is in its own module for easy maintenance and testing.
- **Prompt-Driven AI:** All LLM behavior is controlled by editable prompt files, making it easy to iterate without code changes.
- **Extensibility:** To add new features, follow the modular pattern—create a service, add to the registry, update types and prompts.
- **Testing:** Add unit/integration tests for each service and controller. Use mocks for external APIs.
- **Environment Variables:** Never commit secrets. Use `.env` for local dev and secret managers for production.
- **Error Handling:** Add try/catch and validation in all user-facing and external API code.
- **Documentation:** Update this README and add comments in code for any new features or patterns.

## Example: Adding a New Intent ("REMINDER")
1. Add `REMINDER` to `IntentType` in `intent.interface.ts`.
2. Update `intent.txt` prompt to include REMINDER logic.
3. Create `reminder.service.ts` in `automations/`.
4. Register the service in `automations.module.ts` and map it in `registry.ts`.
5. (Optional) Add a controller endpoint if you want REST access.

## Development

- `npm run build` - Build the application
- `npm run start` - Start the production server
- `npm run start:dev` - Start the development server
- `npm run test` - Run tests
- `npm run lint` - Run linting

---

**For further changes:**
- Follow the modular structure for new features.
- Use prompt files for all LLM-driven logic.
- Update the registry and types for new automations/intents.
- Keep this README up to date for your team!
