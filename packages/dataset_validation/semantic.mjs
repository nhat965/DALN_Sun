import { issue, SEVERITY } from "./report.mjs";

function addDuplicateIssues(items, idField, entityType, basePath, issues) {
  const seen = new Map();
  items.forEach((item, index) => {
    const id = item[idField];
    if (seen.has(id)) {
      issues.push(issue({
        code: "DUPLICATE_ID",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType,
        entityId: id,
        jsonPath: `${basePath}/${index}/${idField}`,
        message: `${entityType} ID '${id}' duplicates ${basePath}/${seen.get(id)}/${idField}.`,
        remediation: "Assign a unique ID within the manifest namespace."
      }));
    } else {
      seen.set(id, index);
    }
  });
}

function firstMap(items, idField) {
  const result = new Map();
  for (const item of items) if (!result.has(item[idField])) result.set(item[idField], item);
  return result;
}

function referenceIssue({ code = "BROKEN_REFERENCE", entityType, entityId, jsonPath, reference, expected }) {
  return issue({
    code,
    severity: SEVERITY.FAIL,
    layer: "semantic",
    entityType,
    entityId,
    jsonPath,
    message: `Reference '${reference}' does not resolve to ${expected}.`,
    remediation: `Declare the referenced ${expected} and use its exact ID.`
  });
}

function wrongAssetType(entityType, entityId, jsonPath, asset, expected) {
  return issue({
    code: "INCOMPATIBLE_ASSET_TYPE",
    severity: SEVERITY.FAIL,
    layer: "semantic",
    entityType,
    entityId,
    jsonPath,
    message: `Asset '${asset.asset_id}' has type '${asset.asset_type}', expected '${expected}'.`,
    remediation: "Reference an asset with the required type; do not relabel a mismatched file."
  });
}

function frameRateValue(value) {
  return typeof value === "number" ? value : value.numerator / value.denominator;
}

function validateStreamMetadata(stream, camera, sensorOwners, index, issues) {
  const path = `/video_streams/${index}`;
  if (stream.frame_count !== undefined && stream.duration_seconds !== undefined) {
    if (stream.metadata_status !== "verified") {
      issues.push(issue({
        code: "METADATA_CONSISTENCY_UNVERIFIED",
        severity: SEVERITY.WARNING,
        layer: "semantic",
        entityType: "video_stream",
        entityId: stream.stream_id,
        jsonPath: path,
        message: "Frame count, duration, and FPS are declared but not verified; no CFR equality is asserted.",
        remediation: "Record observed metadata and rate mode before treating the relationship as verified."
      }));
    } else {
      const fps = frameRateValue(stream.frame_rate);
      const expected = stream.frame_count / fps;
      const tolerance = Math.max(0.05, 1 / fps);
      if (Math.abs(stream.duration_seconds - expected) > tolerance) {
        issues.push(issue({
          code: "FRAME_DURATION_MISMATCH",
          severity: SEVERITY.FAIL,
          layer: "semantic",
          entityType: "video_stream",
          entityId: stream.stream_id,
          jsonPath: `${path}/duration_seconds`,
          message: `Duration differs from frame_count/FPS by more than ${tolerance.toFixed(6)} seconds.`,
          remediation: "Correct verified CFR metadata or mark metadata unverified/VFR where appropriate."
        }));
      }
    }
  } else {
    issues.push(issue({
      code: "METADATA_CONSISTENCY_NOT_EVALUATED",
      severity: SEVERITY.WARNING,
      layer: "semantic",
      entityType: "video_stream",
      entityId: stream.stream_id,
      jsonPath: path,
      message: "Frame count, duration, and FPS are not all present; CFR duration consistency was not evaluated.",
      remediation: "Add observed metadata when available; do not infer missing values."
    }));
  }

  if (camera?.camera_type === "monocular" && stream.encoded_resolution) {
    const sensor = camera.sensors[0];
    if (sensor.encoded_resolution && (
      sensor.encoded_resolution.width !== stream.encoded_resolution.width
      || sensor.encoded_resolution.height !== stream.encoded_resolution.height
    )) {
      issues.push(issue({
        code: "MONOCULAR_RESOLUTION_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "video_stream",
        entityId: stream.stream_id,
        jsonPath: `${path}/encoded_resolution`,
        message: "Monocular stream resolution differs from its sensor encoded resolution.",
        remediation: "Use independently verified stream and sensor resolutions."
      }));
    }
  }

  if (camera?.camera_type === "stereo" && stream.encoded_resolution) {
    const layout = camera.configuration?.stereo_layout;
    if (!layout) {
      issues.push(issue({
        code: "STEREO_LAYOUT_NOT_EVALUATED",
        severity: SEVERITY.WARNING,
        layer: "semantic",
        entityType: "camera",
        entityId: camera.camera_id,
        jsonPath: `/cameras/${camera.__index}/configuration`,
        message: "No explicit stereo regions are declared; side-by-side layout was not assumed.",
        remediation: "Declare verified stereo_layout regions before checking encoded packing."
      }));
    } else {
      const regions = Array.isArray(layout.regions) ? layout.regions : [];
      const referenced = new Set();
      for (let regionIndex = 0; regionIndex < regions.length; regionIndex += 1) {
        const region = regions[regionIndex];
        const values = [region.x, region.y, region.width, region.height];
        const validNumbers = values.every(Number.isInteger) && region.x >= 0 && region.y >= 0
          && region.width > 0 && region.height > 0;
        const inside = validNumbers
          && region.x + region.width <= stream.encoded_resolution.width
          && region.y + region.height <= stream.encoded_resolution.height;
        const owner = sensorOwners.get(region.sensor_ref);
        if (!owner || owner.cameraId !== camera.camera_id || referenced.has(region.sensor_ref) || !inside) {
          issues.push(issue({
            code: "INVALID_STEREO_REGION",
            severity: SEVERITY.FAIL,
            layer: "semantic",
            entityType: "camera",
            entityId: camera.camera_id,
            jsonPath: `/cameras/${camera.__index}/configuration/stereo_layout/regions/${regionIndex}`,
            message: "Stereo region is invalid, duplicated, outside the frame, or references a foreign sensor.",
            remediation: "Declare one in-bounds region for each owned stereo sensor."
          }));
        }
        referenced.add(region.sensor_ref);
      }
      if (regions.length !== camera.stereo.sensor_refs.length) {
        issues.push(issue({
          code: "INVALID_STEREO_REGION",
          severity: SEVERITY.FAIL,
          layer: "semantic",
          entityType: "camera",
          entityId: camera.camera_id,
          jsonPath: `/cameras/${camera.__index}/configuration/stereo_layout/regions`,
          message: "Stereo region count does not match the declared stereo sensor count.",
          remediation: "Declare exactly one region for each stereo sensor."
        }));
      }
    }
  }
}

export function validateManifestSemantics(document) {
  const issues = [];
  const assets = document.assets ?? [];
  const cameras = (document.cameras ?? []).map((camera, index) => ({ ...camera, __index: index }));
  const streams = document.video_streams ?? [];
  const calibrations = document.calibrations ?? [];
  const coordinates = document.coordinate_systems ?? [];
  const groundTruth = document.ground_truth ?? [];
  const spatialAssets = document.spatial_assets ?? [];

  addDuplicateIssues(assets, "asset_id", "asset", "/assets", issues);
  addDuplicateIssues(cameras, "camera_id", "camera", "/cameras", issues);
  addDuplicateIssues(streams, "stream_id", "video_stream", "/video_streams", issues);
  addDuplicateIssues(calibrations, "calibration_id", "calibration", "/calibrations", issues);
  addDuplicateIssues(coordinates, "coordinate_system_id", "coordinate_system", "/coordinate_systems", issues);
  addDuplicateIssues(groundTruth, "ground_truth_id", "ground_truth", "/ground_truth", issues);
  addDuplicateIssues(spatialAssets, "spatial_asset_id", "spatial_asset", "/spatial_assets", issues);

  const sensorEntries = [];
  cameras.forEach((camera, cameraIndex) => camera.sensors.forEach((sensor, sensorIndex) => {
    sensorEntries.push({ ...sensor, cameraId: camera.camera_id, cameraIndex, sensorIndex });
  }));
  const seenSensors = new Map();
  sensorEntries.forEach((sensor) => {
    const sensorPath = `/cameras/${sensor.cameraIndex}/sensors/${sensor.sensorIndex}/sensor_id`;
    if (seenSensors.has(sensor.sensor_id)) {
      issues.push(issue({
        code: "DUPLICATE_ID",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "sensor",
        entityId: sensor.sensor_id,
        jsonPath: sensorPath,
        message: `Sensor ID '${sensor.sensor_id}' duplicates ${seenSensors.get(sensor.sensor_id)}.`,
        remediation: "Sensor IDs are manifest-global because references do not carry a camera namespace."
      }));
    } else {
      seenSensors.set(sensor.sensor_id, sensorPath);
    }
  });

  const assetMap = firstMap(assets, "asset_id");
  const cameraMap = firstMap(cameras, "camera_id");
  const calibrationMap = firstMap(calibrations, "calibration_id");
  const coordinateMap = firstMap(coordinates, "coordinate_system_id");
  const sensorOwners = firstMap(sensorEntries, "sensor_id");

  cameras.forEach((camera, cameraIndex) => {
    if (camera.camera_type === "stereo") {
      camera.stereo.sensor_refs.forEach((sensorRef, sensorIndex) => {
        const owner = sensorOwners.get(sensorRef);
        if (!owner || owner.cameraId !== camera.camera_id) {
          issues.push(issue({
            code: "STEREO_SENSOR_OWNERSHIP_MISMATCH",
            severity: SEVERITY.FAIL,
            layer: "semantic",
            entityType: "camera",
            entityId: camera.camera_id,
            jsonPath: `/cameras/${cameraIndex}/stereo/sensor_refs/${sensorIndex}`,
            message: `Stereo sensor '${sensorRef}' is missing or belongs to another camera.`,
            remediation: "Reference exactly the two sensors owned by this stereo camera."
          }));
        }
      });
    }
    camera.sensors.forEach((sensor, sensorIndex) => {
      if (sensor.calibration_ref) {
        const calibration = calibrationMap.get(sensor.calibration_ref);
        if (!calibration) {
          issues.push(referenceIssue({ entityType: "sensor", entityId: sensor.sensor_id, jsonPath: `/cameras/${cameraIndex}/sensors/${sensorIndex}/calibration_ref`, reference: sensor.calibration_ref, expected: "calibration" }));
        } else if (calibration.camera_ref !== camera.camera_id || !calibration.sensor_refs.includes(sensor.sensor_id)) {
          issues.push(issue({
            code: "CALIBRATION_OWNERSHIP_MISMATCH",
            severity: SEVERITY.FAIL,
            layer: "semantic",
            entityType: "sensor",
            entityId: sensor.sensor_id,
            jsonPath: `/cameras/${cameraIndex}/sensors/${sensorIndex}/calibration_ref`,
            message: `Calibration '${calibration.calibration_id}' does not own this camera/sensor pair.`,
            remediation: "Reference a calibration whose camera_ref and sensor_refs exactly include this sensor."
          }));
        }
      }
    });
  });

  streams.forEach((stream, index) => {
    const base = `/video_streams/${index}`;
    const camera = cameraMap.get(stream.camera_ref);
    if (!camera) issues.push(referenceIssue({ entityType: "video_stream", entityId: stream.stream_id, jsonPath: `${base}/camera_ref`, reference: stream.camera_ref, expected: "camera" }));
    stream.sensor_refs.forEach((sensorRef, sensorIndex) => {
      const owner = sensorOwners.get(sensorRef);
      if (!owner) issues.push(referenceIssue({ entityType: "video_stream", entityId: stream.stream_id, jsonPath: `${base}/sensor_refs/${sensorIndex}`, reference: sensorRef, expected: "sensor" }));
      else if (owner.cameraId !== stream.camera_ref) issues.push(issue({
        code: "SENSOR_OWNERSHIP_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "video_stream",
        entityId: stream.stream_id,
        jsonPath: `${base}/sensor_refs/${sensorIndex}`,
        message: `Sensor '${sensorRef}' belongs to camera '${owner.cameraId}', not '${stream.camera_ref}'.`,
        remediation: "Reference only sensors owned by the stream camera."
      }));
    });
    const asset = assetMap.get(stream.asset_ref);
    if (!asset) issues.push(referenceIssue({ entityType: "video_stream", entityId: stream.stream_id, jsonPath: `${base}/asset_ref`, reference: stream.asset_ref, expected: "video asset" }));
    else if (asset.asset_type !== "video") issues.push(wrongAssetType("video_stream", stream.stream_id, `${base}/asset_ref`, asset, "video"));
    validateStreamMetadata(stream, camera, sensorOwners, index, issues);
  });

  const synchronizationGroups = new Map();
  streams.forEach((stream, index) => {
    const groupId = stream.synchronization?.group_id;
    if (!groupId || stream.synchronization.verification_status !== "verified") return;
    const group = synchronizationGroups.get(groupId) ?? [];
    group.push({ stream, index });
    synchronizationGroups.set(groupId, group);
  });
  for (const [groupId, group] of synchronizationGroups) {
    const timestampReferences = new Set(group.map(({ stream }) => stream.timestamp_reference).filter(Boolean));
    const missingTimestamp = group.some(({ stream }) => !stream.timestamp_reference);
    if (timestampReferences.size > 1) {
      issues.push(issue({
        code: "SYNC_TIMESTAMP_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "synchronization_group",
        entityId: groupId,
        jsonPath: "/video_streams",
        message: "Verified synchronization group contains different timestamp references.",
        remediation: "Do not mark synchronization verified until timestamp references agree."
      }));
    } else if (missingTimestamp) {
      issues.push(issue({
        code: "SYNC_TIMESTAMP_NOT_EVALUATED",
        severity: SEVERITY.WARNING,
        layer: "semantic",
        entityType: "synchronization_group",
        entityId: groupId,
        jsonPath: "/video_streams",
        message: "Verified synchronization group lacks timestamp reference metadata for at least one stream.",
        remediation: "Record source-backed timestamp references or downgrade verification status."
      }));
    }
  }

  calibrations.forEach((calibration, index) => {
    const base = `/calibrations/${index}`;
    const camera = cameraMap.get(calibration.camera_ref);
    if (!camera) issues.push(referenceIssue({ entityType: "calibration", entityId: calibration.calibration_id, jsonPath: `${base}/camera_ref`, reference: calibration.camera_ref, expected: "camera" }));
    calibration.sensor_refs.forEach((sensorRef, sensorIndex) => {
      const owner = sensorOwners.get(sensorRef);
      if (!owner) issues.push(referenceIssue({ entityType: "calibration", entityId: calibration.calibration_id, jsonPath: `${base}/sensor_refs/${sensorIndex}`, reference: sensorRef, expected: "sensor" }));
      else if (owner.cameraId !== calibration.camera_ref) issues.push(issue({
        code: "CALIBRATION_OWNERSHIP_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "calibration",
        entityId: calibration.calibration_id,
        jsonPath: `${base}/sensor_refs/${sensorIndex}`,
        message: `Sensor '${sensorRef}' is not owned by calibration camera '${calibration.camera_ref}'.`,
        remediation: "Use exact camera/sensor ownership in calibration metadata."
      }));
    });
    const asset = assetMap.get(calibration.asset_ref);
    if (!asset) issues.push(referenceIssue({ entityType: "calibration", entityId: calibration.calibration_id, jsonPath: `${base}/asset_ref`, reference: calibration.asset_ref, expected: "calibration asset" }));
    else if (asset.asset_type !== "calibration") issues.push(wrongAssetType("calibration", calibration.calibration_id, `${base}/asset_ref`, asset, "calibration"));
    if (calibration.coordinate_system_ref && !coordinateMap.has(calibration.coordinate_system_ref)) issues.push(referenceIssue({ entityType: "calibration", entityId: calibration.calibration_id, jsonPath: `${base}/coordinate_system_ref`, reference: calibration.coordinate_system_ref, expected: "coordinate system" }));
    if (calibration.revision === "unknown") issues.push(issue({
      code: "CALIBRATION_REVISION_UNKNOWN",
      severity: SEVERITY.WARNING,
      layer: "semantic",
      entityType: "calibration",
      entityId: calibration.calibration_id,
      jsonPath: `${base}/revision`,
      message: "Calibration revision compatibility is unknown.",
      remediation: "Record an exact publisher revision or an evidence-backed mapping."
    }));
  });

  groundTruth.forEach((item, index) => {
    const base = `/ground_truth/${index}`;
    const asset = assetMap.get(item.asset_ref);
    if (!asset) issues.push(referenceIssue({ entityType: "ground_truth", entityId: item.ground_truth_id, jsonPath: `${base}/asset_ref`, reference: item.asset_ref, expected: "annotation asset" }));
    else if (asset.asset_type !== "annotation") issues.push(wrongAssetType("ground_truth", item.ground_truth_id, `${base}/asset_ref`, asset, "annotation"));
    if (item.coordinate_system_ref && !coordinateMap.has(item.coordinate_system_ref)) issues.push(referenceIssue({ entityType: "ground_truth", entityId: item.ground_truth_id, jsonPath: `${base}/coordinate_system_ref`, reference: item.coordinate_system_ref, expected: "coordinate system" }));
    if (!item.frame_reference) issues.push(issue({
      code: "GROUND_TRUTH_TIME_REFERENCE_NOT_EVALUATED",
      severity: SEVERITY.WARNING,
      layer: "semantic",
      entityType: "ground_truth",
      entityId: item.ground_truth_id,
      jsonPath: base,
      message: "Ground truth has no frame or timestamp reference; temporal alignment was not evaluated.",
      remediation: "Declare the publisher frame/time reference when available."
    }));
  });

  spatialAssets.forEach((item, index) => {
    const base = `/spatial_assets/${index}`;
    const asset = assetMap.get(item.asset_ref);
    if (!asset) issues.push(referenceIssue({ entityType: "spatial_asset", entityId: item.spatial_asset_id, jsonPath: `${base}/asset_ref`, reference: item.asset_ref, expected: `${item.kind} asset` }));
    else if (asset.asset_type !== item.kind) issues.push(wrongAssetType("spatial_asset", item.spatial_asset_id, `${base}/asset_ref`, asset, item.kind));
    if (item.coordinate_system_ref && !coordinateMap.has(item.coordinate_system_ref)) issues.push(referenceIssue({ entityType: "spatial_asset", entityId: item.spatial_asset_id, jsonPath: `${base}/coordinate_system_ref`, reference: item.coordinate_system_ref, expected: "coordinate system" }));
    if (item.site_ref !== document.site.site_id) issues.push(issue({
      code: "CROSS_SITE_ASSET",
      severity: SEVERITY.FAIL,
      layer: "semantic",
      entityType: "spatial_asset",
      entityId: item.spatial_asset_id,
      jsonPath: `${base}/site_ref`,
      message: `Spatial asset site '${item.site_ref}' does not exactly match '${document.site.site_id}'.`,
      remediation: "Do not attach layouts from a different site."
    }));
    if (document.site.scene_revision === "unknown" || item.scene_revision_ref === "unknown") {
      issues.push(issue({
        code: "SCENE_REVISION_UNKNOWN",
        severity: SEVERITY.WARNING,
        layer: "semantic",
        entityType: "spatial_asset",
        entityId: item.spatial_asset_id,
        jsonPath: `${base}/scene_revision_ref`,
        message: "Scene revision compatibility is unknown; alignment is not treated as verified.",
        remediation: "Provide exact revision evidence or an explicit provenance-backed mapping."
      }));
    } else if (item.scene_revision_ref !== document.site.scene_revision) {
      issues.push(issue({
        code: "SCENE_REVISION_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "spatial_asset",
        entityId: item.spatial_asset_id,
        jsonPath: `${base}/scene_revision_ref`,
        message: `Revision '${item.scene_revision_ref}' does not exactly match '${document.site.scene_revision}'.`,
        remediation: "Use an exact revision or declare an evidence-backed mapping; prefix matches are rejected."
      }));
    }
  });

  coordinates.forEach((coordinate, index) => {
    if (coordinate.units === "unknown") issues.push(issue({
      code: "COORDINATE_UNITS_UNKNOWN",
      severity: SEVERITY.WARNING,
      layer: "semantic",
      entityType: "coordinate_system",
      entityId: coordinate.coordinate_system_id,
      jsonPath: `/coordinate_systems/${index}/units`,
      message: "Coordinate units are unknown.",
      remediation: "Record units only when supported by source evidence."
    }));
    for (const [refIndex, ref] of (coordinate.transform_refs ?? []).entries()) issues.push(issue({
      code: "TRANSFORM_REFERENCE_NOT_EVALUATED",
      severity: SEVERITY.WARNING,
      layer: "semantic",
      entityType: "coordinate_system",
      entityId: coordinate.coordinate_system_id,
      jsonPath: `/coordinate_systems/${index}/transform_refs/${refIndex}`,
      message: `Transform '${ref}' cannot be resolved because schema 1.0.0 has no transform entity registry.`,
      remediation: "Extend the schema through a versioned task before treating transform references as verified."
    }));
    if (coordinate.grid && coordinate.floor_extent) {
      const dimensions = coordinate.grid.size.length;
      const expectedMaximum = coordinate.grid.origin.map((origin, dimension) => (
        origin + coordinate.grid.resolution * coordinate.grid.size[dimension]
      ));
      const tolerance = Math.max(1e-9, coordinate.grid.resolution * 1e-6);
      const minimumMatches = coordinate.floor_extent.minimum.length === dimensions
        && coordinate.floor_extent.minimum.every((value, dimension) => Math.abs(value - coordinate.grid.origin[dimension]) <= tolerance);
      const maximumMatches = coordinate.floor_extent.maximum.length === dimensions
        && coordinate.floor_extent.maximum.every((value, dimension) => Math.abs(value - expectedMaximum[dimension]) <= tolerance);
      if (!minimumMatches || !maximumMatches) issues.push(issue({
        code: "GRID_EXTENT_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "semantic",
        entityType: "coordinate_system",
        entityId: coordinate.coordinate_system_id,
        jsonPath: `/coordinate_systems/${index}/grid`,
        message: `Grid coverage does not match floor extent within ${tolerance} ${coordinate.units}.`,
        remediation: "Correct source-backed grid origin, resolution, size, or floor extent without guessing units."
      }));
    }
  });

  return { issues };
}
