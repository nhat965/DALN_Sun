# API Specification

Status: design only; no backend is implemented.

All endpoints will be under `/api/v1`. Resource groups are stores, datasets, cameras, calibrations, sessions, tracks, trajectories, zones, analytics, heatmaps, experiments, and jobs. Responses use stable domain DTOs with schema version, data provenance, coordinate version, and update time.

Video processing is submitted to `/jobs`; the API returns a job ID and exposes queued/running/succeeded/failed/cancelled state, progress, structured errors, artifact links, and cancellation. WebSocket events carry job progress and master-timeline updates. Pagination, validation errors, request IDs, OpenAPI documentation, and authorization policy are required before a public deployment.
