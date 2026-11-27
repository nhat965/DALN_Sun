# Database Design

Planned PostgreSQL/PostGIS entities are `stores`, `store_layouts`, `cameras`, `camera_calibrations`, `video_sessions`, `dataset_manifests`, `shopping_sessions`, `local_tracks`, `global_tracks`, `track_associations`, `trajectory_points`, `zones`, `zone_visits`, `zone_transitions`, `behavior_features`, `behavior_clusters`, `analytics_aggregations`, `model_versions`, `experiments`, and `processing_jobs`.

Every site-scoped table carries `store_id` and layout/coordinate version. Foreign keys prevent a video session from referencing another store's calibration or layout. Unique constraints cover dataset revision plus external ID, camera plus session plus local track ID, and session plus anonymous global track ID. Time values use UTC timestamps plus frame/timebase metadata.

High-volume trajectory points may be written to partitioned Parquet with checksums and schema version; PostgreSQL stores the index, spatial envelope, time range, quality summary, and analytics required for queries. Videos remain object/filesystem assets, never database blobs. Migrations and physical indexes begin in Phase 1; no database has been created yet.
