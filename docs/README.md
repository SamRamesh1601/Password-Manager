# Documentation

This folder contains the documentation for **Personal Password Manager**. It is split into a project-level overview for a general audience and a technical reference for engineers, operators, and security reviewers.

## Documents

| Document | Audience | What it covers |
| --- | --- | --- |
| [Project Overview](./PROJECT_OVERVIEW.md) | Everyone — users, reviewers, stakeholders, new contributors | What the app does, who it is for, key features, the user experience, security at a glance, technology stack, and deployment options |
| [Technical Documentation](./TECHNICAL_DOCUMENTATION.md) | Developers, operators, security reviewers | Architecture, cryptography, authentication and session flows, API reference, database schema and migrations, frontend/backend internals, configuration, deployment, testing, and threat analysis |
| [Root README](../README.md) | Everyone | Quick start, common commands, concise API/database/security summaries, and project structure |

## Suggested reading paths

- **New user or reviewer:** start with the [Project Overview](./PROJECT_OVERVIEW.md), then read the security sections of the [Technical Documentation](./TECHNICAL_DOCUMENTATION.md).
- **New developer:** read the [Project Overview](./PROJECT_OVERVIEW.md), then work through the [Technical Documentation](./TECHNICAL_DOCUMENTATION.md) from top to bottom.
- **Operator / deployer:** focus on [Configuration reference](./TECHNICAL_DOCUMENTATION.md#8-configuration-reference), [Build, test, and deployment](./TECHNICAL_DOCUMENTATION.md#9-build-test-and-deployment), [Operations and troubleshooting](./TECHNICAL_DOCUMENTATION.md#11-operations-and-troubleshooting), and [Security model and threat analysis](./TECHNICAL_DOCUMENTATION.md#10-security-model-and-threat-analysis).
- **Security reviewer:** read [Cryptography and identity](./TECHNICAL_DOCUMENTATION.md#3-cryptography-and-identity), [Security model and threat analysis](./TECHNICAL_DOCUMENTATION.md#10-security-model-and-threat-analysis), and the API/database sections.

## Documentation conventions

- Commands assume the repository root (`D:\Password-Manager` locally) unless stated otherwise.
- `server/` is a separate npm package with its own `package.json`, `node_modules`, and TypeScript build.
- Paths in backticks refer to files in the repository unless prefixed with `/` or a URL.
- "The server" means the Fastify API in `server/`; "the browser" means the React application in `src/`.
- Security statements describe what the current code enforces. They are not a claim of professional audit or certification.

## Keeping documentation current

Update these files in the same pull request whenever behavior, configuration, API contracts, database schema, or security properties change. At minimum, check:

1. `README.md` — quick start, commands, and project structure.
2. `docs/PROJECT_OVERVIEW.md` — user-visible features and deployment options.
3. `docs/TECHNICAL_DOCUMENTATION.md` — API, schema, environment variables, crypto parameters, and flows.
