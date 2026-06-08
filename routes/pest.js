const express = require("express");
const db = require("../db/database");
const router = express.Router();

const EPIDEMIC_TRIGGER_LEVELS = ["严重", "特大"];
const REQUIRED_CLEAN_REVIEWS = 2;
const ENHANCED_PATROL_DAYS = 60;

router.get("/records", (req, res) => {
  const { area_id, category, hazard_level } = req.query;
  let sql = `
    SELECT pdr.*, a.name as area_name,
      CASE WHEN pdr.epidemic_id IS NOT NULL THEN 1 ELSE 0 END as has_epidemic
    FROM pest_disease_records pdr
    LEFT JOIN areas a ON pdr.area_id = a.id
    WHERE 1=1
  `;
  const params = [];
  if (area_id) {
    sql += " AND pdr.area_id = ?";
    params.push(area_id);
  }
  if (category) {
    sql += " AND pdr.category = ?";
    params.push(category);
  }
  if (hazard_level) {
    sql += " AND pdr.hazard_level = ?";
    params.push(hazard_level);
  }
  sql += " ORDER BY pdr.discover_date DESC, pdr.id DESC";
  const records = db.prepare(sql).all(...params);

  for (const r of records) {
    if (r.epidemic_id) {
      r.epidemic = db
        .prepare("SELECT * FROM epidemic_events WHERE id = ?")
        .get(r.epidemic_id);
    }
  }
  res.json(records);
});

router.get("/records/:id", (req, res) => {
  const record = db
    .prepare(
      `
    SELECT pdr.*, a.name as area_name,
      CASE WHEN pdr.epidemic_id IS NOT NULL THEN 1 ELSE 0 END as has_epidemic
    FROM pest_disease_records pdr
    LEFT JOIN areas a ON pdr.area_id = a.id
    WHERE pdr.id = ?
  `,
    )
    .get(req.params.id);
  if (!record) return res.status(404).json({ error: "病虫害记录不存在" });

  if (record.epidemic_id) {
    record.epidemic = db
      .prepare("SELECT * FROM epidemic_events WHERE id = ?")
      .get(record.epidemic_id);
  }
  res.json(record);
});

router.post("/records", (req, res) => {
  const {
    area_id,
    category,
    species_name,
    hazard_level,
    discoverer,
    discover_date,
    affected_area,
    description,
  } = req.body;

  if (
    !area_id ||
    !category ||
    !species_name ||
    !hazard_level ||
    !discoverer ||
    !discover_date
  ) {
    return res.status(400).json({ error: "缺少必填字段" });
  }

  const validCategories = ["病害", "虫害"];
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: "分类应为：病害、虫害" });
  }
  const validLevels = ["轻微", "一般", "严重", "特大"];
  if (!validLevels.includes(hazard_level)) {
    return res
      .status(400)
      .json({ error: "危害等级应为：轻微、一般、严重、特大" });
  }

  try {
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `
        INSERT INTO pest_disease_records
        (area_id, category, species_name, hazard_level, discoverer, discover_date, affected_area, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          area_id,
          category,
          species_name,
          hazard_level,
          discoverer,
          discover_date,
          affected_area || 0,
          description || "",
        );
      const recordId = info.lastInsertRowid;

      let epidemicResult = null;
      if (EPIDEMIC_TRIGGER_LEVELS.includes(hazard_level)) {
        epidemicResult = triggerEpidemic(
          recordId,
          area_id,
          category,
          species_name,
          hazard_level,
          discover_date,
        );
      }

      return { recordId, epidemicResult };
    });

    const result = tx();
    const record = db
      .prepare(
        `
      SELECT pdr.*, a.name as area_name,
        CASE WHEN pdr.epidemic_id IS NOT NULL THEN 1 ELSE 0 END as has_epidemic
      FROM pest_disease_records pdr
      LEFT JOIN areas a ON pdr.area_id = a.id
      WHERE pdr.id = ?
    `,
      )
      .get(result.recordId);

    if (result.epidemicResult) {
      record.epidemic = db
        .prepare("SELECT * FROM epidemic_events WHERE id = ?")
        .get(record.epidemic_id);
      record.epidemic.operations = result.epidemicResult.operations;
      record.epidemic.enhanced_areas = result.epidemicResult.enhancedAreas;
    }

    res.status(201).json(record);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function triggerEpidemic(
  recordId,
  areaId,
  category,
  speciesName,
  hazardLevel,
  discoverDate,
) {
  const triggeredAt = new Date().toISOString().replace("T", " ").slice(0, 19);

  const epidemicInfo = db
    .prepare(
      `
    INSERT INTO epidemic_events
    (source_record_id, area_id, pest_category, species_name, hazard_level, triggered_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `,
    )
    .run(recordId, areaId, category, speciesName, hazardLevel, triggeredAt);
  const epidemicId = epidemicInfo.lastInsertRowid;

  db.prepare(
    "UPDATE pest_disease_records SET epidemic_id = ? WHERE id = ?",
  ).run(epidemicId, recordId);

  const neighbors = db
    .prepare(
      `
    SELECT a.* FROM areas a
    INNER JOIN area_neighbors an ON a.id = an.neighbor_area_id
    WHERE an.area_id = ?
  `,
    )
    .all(areaId);

  const allAreas = [
    { id: areaId, is_source: 1 },
    ...neighbors.map((n) => ({ id: n.id, is_source: 0 })),
  ];

  const enhancedUntil = new Date(Date.now() + ENHANCED_PATROL_DAYS * 86400000)
    .toISOString()
    .slice(0, 10);
  const enhancedAreas = [];
  for (const aa of allAreas) {
    const existing = db
      .prepare("SELECT * FROM area_patrol_settings WHERE area_id = ?")
      .get(aa.id);
    if (existing) {
      db.prepare(
        `
        UPDATE area_patrol_settings
        SET enhanced_frequency_days = 2, enhanced_until = ?
        WHERE area_id = ?
      `,
      ).run(enhancedUntil, aa.id);
    } else {
      db.prepare(
        `
        INSERT INTO area_patrol_settings (area_id, normal_frequency_days, enhanced_frequency_days, enhanced_until)
        VALUES (?, 7, 2, ?)
      `,
      ).run(aa.id, enhancedUntil);
    }
    enhancedAreas.push(aa.id);
  }

  const today = new Date().toISOString().slice(0, 10);
  const insertOp = db.prepare(`
    INSERT INTO maintenance_operations
    (area_id, operation_type, labor_count, materials, operation_date, notes)
    VALUES (?, '病虫害防治', ?, ?, ?, ?)
  `);
  const insertEpidemicOp = db.prepare(`
    INSERT INTO epidemic_operations (epidemic_id, area_id, operation_id, is_source_area)
    VALUES (?, ?, ?, ?)
  `);

  const createdOps = [];
  for (const aa of allAreas) {
    const area = db.prepare("SELECT * FROM areas WHERE id = ?").get(aa.id);
    const laborCount = aa.is_source ? 6 : 3;
    const materials = aa.is_source
      ? "杀虫剂25L、喷雾器3台"
      : "杀虫剂15L、喷雾器2台";
    const noteType = aa.is_source
      ? "原发区"
      : `相邻区（${area ? area.name : ""}）`;
    const opNote = `疫情联防作业：${speciesName}防治（${noteType}）- 疫情ID#${epidemicId}`;

    const opInfo = insertOp.run(aa.id, laborCount, materials, today, opNote);
    insertEpidemicOp.run(
      epidemicId,
      aa.id,
      opInfo.lastInsertRowid,
      aa.is_source,
    );

    createdOps.push({
      operation_id: opInfo.lastInsertRowid,
      area_id: aa.id,
      is_source: aa.is_source,
    });
  }

  return { epidemicId, operations: createdOps, enhancedAreas };
}

router.get("/epidemics", (req, res) => {
  const { status, area_id } = req.query;
  let sql = `
    SELECT ee.*, a.name as area_name,
      pdr.category as pest_category, pdr.species_name as pest_species, pdr.hazard_level,
      (SELECT COUNT(*) FROM epidemic_operations eo WHERE eo.epidemic_id = ee.id) as op_count,
      (SELECT COUNT(*) FROM epidemic_reviews er WHERE er.epidemic_id = ee.id) as review_count
    FROM epidemic_events ee
    LEFT JOIN areas a ON ee.area_id = a.id
    LEFT JOIN pest_disease_records pdr ON ee.source_record_id = pdr.id
    WHERE 1=1
  `;
  const params = [];
  if (status) {
    sql += " AND ee.status = ?";
    params.push(status);
  }
  if (area_id) {
    sql += " AND ee.area_id = ?";
    params.push(area_id);
  }
  sql += " ORDER BY ee.triggered_at DESC, ee.id DESC";
  const epidemics = db.prepare(sql).all(...params);

  for (const e of epidemics) {
    e.covered_areas = db
      .prepare(
        `
      SELECT a.id, a.name, eo.is_source_area
      FROM epidemic_operations eo
      LEFT JOIN areas a ON eo.area_id = a.id
      WHERE eo.epidemic_id = ?
      GROUP BY a.id
    `,
      )
      .all(e.id);
    e.reviews = db
      .prepare(
        `
      SELECT er.*, a.name as area_name
      FROM epidemic_reviews er
      LEFT JOIN areas a ON er.area_id = a.id
      WHERE er.epidemic_id = ?
      ORDER BY er.review_date DESC
    `,
      )
      .all(e.id);
  }
  res.json(epidemics);
});

router.get("/epidemics/:id", (req, res) => {
  const epidemic = db
    .prepare(
      `
    SELECT ee.*, a.name as area_name,
      pdr.description as source_description
    FROM epidemic_events ee
    LEFT JOIN areas a ON ee.area_id = a.id
    LEFT JOIN pest_disease_records pdr ON ee.source_record_id = pdr.id
    WHERE ee.id = ?
  `,
    )
    .get(req.params.id);
  if (!epidemic) return res.status(404).json({ error: "疫情事件不存在" });

  epidemic.source_record = db
    .prepare(
      `
    SELECT pdr.*, a.name as area_name
    FROM pest_disease_records pdr
    LEFT JOIN areas a ON pdr.area_id = a.id
    WHERE pdr.id = ?
  `,
    )
    .get(epidemic.source_record_id);

  epidemic.operations = db
    .prepare(
      `
    SELECT eo.*, mo.operation_type, mo.operation_date, mo.labor_count, mo.materials, mo.notes,
      a.name as area_name
    FROM epidemic_operations eo
    LEFT JOIN maintenance_operations mo ON eo.operation_id = mo.id
    LEFT JOIN areas a ON eo.area_id = a.id
    WHERE eo.epidemic_id = ?
    ORDER BY eo.id
  `,
    )
    .all(epidemic.id);

  epidemic.reviews = db
    .prepare(
      `
    SELECT er.*, a.name as area_name
    FROM epidemic_reviews er
    LEFT JOIN areas a ON er.area_id = a.id
    WHERE er.epidemic_id = ?
    ORDER BY er.review_date DESC
  `,
    )
    .all(epidemic.id);

  epidemic.covered_area_ids = [
    ...new Set(epidemic.operations.map((o) => o.area_id)),
  ];

  res.json(epidemic);
});

router.post("/epidemics/:id/reviews", (req, res) => {
  const epidemic = db
    .prepare("SELECT * FROM epidemic_events WHERE id = ?")
    .get(req.params.id);
  if (!epidemic) return res.status(404).json({ error: "疫情事件不存在" });
  if (epidemic.status === "已解除") {
    return res.status(400).json({ error: "该疫情已解除，无需复查" });
  }

  const { area_id, reviewer, review_date, has_recurrence, notes } = req.body;
  if (!area_id || !reviewer || !review_date) {
    return res.status(400).json({ error: "缺少必填字段" });
  }

  const covered = db
    .prepare(
      "SELECT COUNT(*) as c FROM epidemic_operations WHERE epidemic_id = ? AND area_id = ?",
    )
    .get(epidemic.id, area_id).c;
  if (covered === 0) {
    return res.status(400).json({ error: "该片区不在本次疫情联防范围内" });
  }

  try {
    const tx = db.transaction(() => {
      db.prepare(
        `
        INSERT INTO epidemic_reviews
        (epidemic_id, area_id, reviewer, review_date, has_recurrence, notes)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        epidemic.id,
        area_id,
        reviewer,
        review_date,
        has_recurrence ? 1 : 0,
        notes || "",
      );

      const reviews = db
        .prepare(
          `
        SELECT er.* FROM epidemic_reviews er
        WHERE er.epidemic_id = ?
        ORDER BY er.review_date DESC, er.id DESC
      `,
        )
        .all(epidemic.id);

      let newConsecutive = epidemic.consecutive_clean_reviews;
      if (has_recurrence) {
        newConsecutive = 0;
      } else {
        const totalAreas = db
          .prepare(
            "SELECT COUNT(DISTINCT area_id) FROM epidemic_operations WHERE epidemic_id = ?",
          )
          .get(epidemic.id)["COUNT(DISTINCT area_id)"];

        const dateMap = {};
        for (const r of reviews) {
          if (!dateMap[r.review_date]) {
            dateMap[r.review_date] = {
              clean: 0,
              total: 0,
              hasRecurrence: false,
            };
          }
          dateMap[r.review_date].total++;
          if (r.has_recurrence) {
            dateMap[r.review_date].hasRecurrence = true;
          } else {
            dateMap[r.review_date].clean++;
          }
        }

        const sortedDates = Object.keys(dateMap).sort().reverse();
        let consecutive = 0;
        for (const d of sortedDates) {
          const info = dateMap[d];
          if (!info.hasRecurrence && info.clean >= totalAreas) {
            consecutive++;
            if (consecutive >= REQUIRED_CLEAN_REVIEWS) break;
          } else {
            break;
          }
        }
        newConsecutive = consecutive;
      }

      let newStatus = epidemic.status;
      let liftedAt = epidemic.lifted_at;

      if (newConsecutive >= REQUIRED_CLEAN_REVIEWS) {
        newStatus = "已解除";
        liftedAt = new Date().toISOString().replace("T", " ").slice(0, 19);

        const coveredAreaIds = db
          .prepare(
            "SELECT DISTINCT area_id FROM epidemic_operations WHERE epidemic_id = ?",
          )
          .all(epidemic.id)
          .map((r) => r.area_id);
        for (const aid of coveredAreaIds) {
          const setting = db
            .prepare("SELECT * FROM area_patrol_settings WHERE area_id = ?")
            .get(aid);
          if (setting && setting.enhanced_frequency_days) {
            db.prepare(
              "UPDATE area_patrol_settings SET enhanced_frequency_days = NULL, enhanced_until = NULL WHERE area_id = ?",
            ).run(aid);
          }
        }
      }

      db.prepare(
        `
        UPDATE epidemic_events
        SET consecutive_clean_reviews = ?, last_review_date = ?, status = ?, lifted_at = ?
        WHERE id = ?
      `,
      ).run(newConsecutive, review_date, newStatus, liftedAt, epidemic.id);

      return { newConsecutive, newStatus, liftedAt };
    });

    const result = tx();
    const updated = db
      .prepare("SELECT * FROM epidemic_events WHERE id = ?")
      .get(epidemic.id);
    res.json({
      epidemic: updated,
      consecutive_clean_reviews: result.newConsecutive,
      status: result.newStatus,
      lifted: result.newStatus === "已解除",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/epidemics/:id/lift", (req, res) => {
  const epidemic = db
    .prepare("SELECT * FROM epidemic_events WHERE id = ?")
    .get(req.params.id);
  if (!epidemic) return res.status(404).json({ error: "疫情事件不存在" });

  const tx = db.transaction(() => {
    const liftedAt = new Date().toISOString().replace("T", " ").slice(0, 19);
    db.prepare(
      "UPDATE epidemic_events SET status = '已解除', lifted_at = ? WHERE id = ?",
    ).run(liftedAt, epidemic.id);

    const coveredAreaIds = db
      .prepare(
        "SELECT DISTINCT area_id FROM epidemic_operations WHERE epidemic_id = ?",
      )
      .all(epidemic.id)
      .map((r) => r.area_id);
    for (const aid of coveredAreaIds) {
      db.prepare(
        "UPDATE area_patrol_settings SET enhanced_frequency_days = NULL, enhanced_until = NULL WHERE area_id = ?",
      ).run(aid);
    }
  });
  tx();

  const updated = db
    .prepare("SELECT * FROM epidemic_events WHERE id = ?")
    .get(epidemic.id);
  res.json({
    epidemic: updated,
    message: "疫情已手动解除，巡查频次已恢复正常",
  });
});

router.get("/patrol/areas", (req, res) => {
  const areas = db.prepare("SELECT * FROM areas ORDER BY id").all();
  const result = areas.map((a) => {
    const setting = db
      .prepare("SELECT * FROM area_patrol_settings WHERE area_id = ?")
      .get(a.id);
    const activeEpidemics = db
      .prepare(
        `
      SELECT ee.* FROM epidemic_events ee
      INNER JOIN epidemic_operations eo ON ee.id = eo.epidemic_id
      WHERE ee.status = '联防中' AND eo.area_id = ?
    `,
      )
      .all(a.id);

    let currentFreq = setting ? setting.normal_frequency_days : 7;
    let enhancedUntil = null;
    let isEnhanced = false;

    if (setting && setting.enhanced_frequency_days && setting.enhanced_until) {
      const today = new Date().toISOString().slice(0, 10);
      if (setting.enhanced_until >= today) {
        currentFreq = setting.enhanced_frequency_days;
        enhancedUntil = setting.enhanced_until;
        isEnhanced = true;
      }
    }

    return {
      area_id: a.id,
      area_name: a.name,
      normal_frequency_days: setting ? setting.normal_frequency_days : 7,
      current_frequency_days: currentFreq,
      is_enhanced: isEnhanced,
      enhanced_until: enhancedUntil,
      active_epidemics: activeEpidemics.map((e) => ({
        id: e.id,
        pest_species: e.species_name,
        hazard_level: e.hazard_level,
      })),
    };
  });
  res.json(result);
});

router.get("/stats/overview", (req, res) => {
  const totalRecords = db
    .prepare("SELECT COUNT(*) as c FROM pest_disease_records")
    .get().c;
  const activeEpidemics = db
    .prepare(
      "SELECT COUNT(*) as c FROM epidemic_events WHERE status = '联防中'",
    )
    .get().c;
  const liftedEpidemics = db
    .prepare(
      "SELECT COUNT(*) as c FROM epidemic_events WHERE status = '已解除'",
    )
    .get().c;
  const totalEpidemics = activeEpidemics + liftedEpidemics;

  const byCategory = db
    .prepare(
      `
    SELECT category, COUNT(*) as count FROM pest_disease_records GROUP BY category
  `,
    )
    .all();

  const byLevel = db
    .prepare(
      `
    SELECT hazard_level, COUNT(*) as count FROM pest_disease_records GROUP BY hazard_level
  `,
    )
    .all();

  const liftedWithDates = db
    .prepare(
      `
    SELECT triggered_at, lifted_at FROM epidemic_events WHERE status = '已解除' AND lifted_at IS NOT NULL
  `,
    )
    .all();

  let avgLiftDays = null;
  if (liftedWithDates.length > 0) {
    const totalDays = liftedWithDates.reduce((sum, e) => {
      const t = new Date(e.triggered_at).getTime();
      const l = new Date(e.lifted_at).getTime();
      return sum + Math.ceil((l - t) / 86400000);
    }, 0);
    avgLiftDays = Math.round((totalDays / liftedWithDates.length) * 10) / 10;
  }

  res.json({
    total_records: totalRecords,
    total_epidemics: totalEpidemics,
    active_epidemics: activeEpidemics,
    lifted_epidemics: liftedEpidemics,
    average_lift_days: avgLiftDays,
    by_category: byCategory,
    by_hazard_level: byLevel,
  });
});

router.get("/stats/by-area", (req, res) => {
  const areas = db.prepare("SELECT * FROM areas ORDER BY id").all();
  const result = areas.map((a) => {
    const recordCount = db
      .prepare(
        "SELECT COUNT(*) as c FROM pest_disease_records WHERE area_id = ?",
      )
      .get(a.id).c;

    const epidemicCount = db
      .prepare(
        `
      SELECT COUNT(DISTINCT ee.id) as c
      FROM epidemic_events ee
      INNER JOIN epidemic_operations eo ON ee.id = eo.epidemic_id
      WHERE eo.area_id = ?
    `,
      )
      .get(a.id).c;

    const activeCount = db
      .prepare(
        `
      SELECT COUNT(DISTINCT ee.id) as c
      FROM epidemic_events ee
      INNER JOIN epidemic_operations eo ON ee.id = eo.epidemic_id
      WHERE ee.status = '联防中' AND eo.area_id = ?
    `,
      )
      .get(a.id).c;

    const coveredByEpidemic = db
      .prepare(
        `
      SELECT COUNT(DISTINCT eo.area_id) as c
      FROM epidemic_events ee
      INNER JOIN epidemic_operations eo ON ee.id = eo.epidemic_id
      WHERE ee.area_id = ?
    `,
      )
      .get(a.id).c;

    return {
      area_id: a.id,
      area_name: a.name,
      pest_disease_count: recordCount,
      epidemic_involvement_count: epidemicCount,
      active_epidemic_count: activeCount,
      avg_covered_areas_per_outbreak: coveredByEpidemic,
    };
  });
  res.json(result);
});

router.get("/stats/epidemic-summary", (req, res) => {
  const epidemics = db
    .prepare(
      `
    SELECT ee.*, a.name as area_name,
      pdr.species_name
    FROM epidemic_events ee
    LEFT JOIN areas a ON ee.area_id = a.id
    LEFT JOIN pest_disease_records pdr ON ee.source_record_id = pdr.id
    ORDER BY ee.triggered_at DESC
  `,
    )
    .all();

  const result = epidemics.map((e) => {
    const coveredAreas = db
      .prepare(
        `
      SELECT COUNT(DISTINCT area_id) as c FROM epidemic_operations WHERE epidemic_id = ?
    `,
      )
      .get(e.id).c;

    const reviewCount = db
      .prepare(
        `
      SELECT COUNT(*) as c FROM epidemic_reviews WHERE epidemic_id = ?
    `,
      )
      .get(e.id).c;

    let liftDays = null;
    if (e.status === "已解除" && e.lifted_at) {
      const t = new Date(e.triggered_at).getTime();
      const l = new Date(e.lifted_at).getTime();
      liftDays = Math.ceil((l - t) / 86400000);
    }

    return {
      id: e.id,
      area_name: e.area_name,
      pest_species: e.species_name,
      hazard_level: e.hazard_level,
      triggered_at: e.triggered_at,
      status: e.status,
      lifted_at: e.lifted_at,
      lift_days: liftDays,
      covered_areas: coveredAreas,
      review_count: reviewCount,
      consecutive_clean_reviews: e.consecutive_clean_reviews,
    };
  });
  res.json(result);
});

router.get("/neighbors/:areaId", (req, res) => {
  const area = db
    .prepare("SELECT * FROM areas WHERE id = ?")
    .get(req.params.areaId);
  if (!area) return res.status(404).json({ error: "片区不存在" });
  const neighbors = db
    .prepare(
      `
    SELECT a.* FROM areas a
    INNER JOIN area_neighbors an ON a.id = an.neighbor_area_id
    WHERE an.area_id = ?
    ORDER BY a.id
  `,
    )
    .all(req.params.areaId);
  res.json({ area, neighbors });
});

router.put("/neighbors/:areaId", (req, res) => {
  const area = db
    .prepare("SELECT * FROM areas WHERE id = ?")
    .get(req.params.areaId);
  if (!area) return res.status(404).json({ error: "片区不存在" });
  const { neighbor_ids } = req.body;
  if (!Array.isArray(neighbor_ids)) {
    return res.status(400).json({ error: "neighbor_ids 应为数组" });
  }

  const tx = db.transaction(() => {
    db.prepare("DELETE FROM area_neighbors WHERE area_id = ?").run(
      req.params.areaId,
    );
    const insert = db.prepare(
      "INSERT OR IGNORE INTO area_neighbors (area_id, neighbor_area_id) VALUES (?, ?)",
    );
    for (const nid of neighbor_ids) {
      if (parseInt(nid) !== parseInt(req.params.areaId)) {
        insert.run(req.params.areaId, nid);
      }
    }
  });
  tx();

  const neighbors = db
    .prepare(
      `
    SELECT a.* FROM areas a
    INNER JOIN area_neighbors an ON a.id = an.neighbor_area_id
    WHERE an.area_id = ?
    ORDER BY a.id
  `,
    )
    .all(req.params.areaId);
  res.json({ area, neighbors });
});

module.exports = router;
