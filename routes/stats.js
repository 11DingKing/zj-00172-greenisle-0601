const express = require("express");
const db = require("../db/database");
const router = express.Router();

router.get("/overview", (req, res) => {
  const totalAreas = db.prepare("SELECT COUNT(*) as c FROM areas").get().c;
  const totalTasks = db
    .prepare("SELECT COUNT(*) as c FROM restoration_tasks")
    .get().c;
  const totalPlanted = db
    .prepare("SELECT COALESCE(SUM(quantity), 0) as s FROM restoration_tasks")
    .get().s;
  const totalOps = db
    .prepare("SELECT COUNT(*) as c FROM maintenance_operations")
    .get().c;
  const totalDamages = db
    .prepare("SELECT COUNT(*) as c FROM typhoon_damages")
    .get().c;
  const pendingDamages = db
    .prepare(
      "SELECT COUNT(*) as c FROM typhoon_damages WHERE status = '待处理'",
    )
    .get().c;

  const totalMaterials = db
    .prepare("SELECT COUNT(*) as c FROM materials")
    .get().c;
  const lowStockCount = db
    .prepare(
      "SELECT COUNT(*) as c FROM materials WHERE current_stock <= safety_stock",
    )
    .get().c;
  const totalStockIn = db
    .prepare("SELECT COALESCE(SUM(quantity),0) as s FROM stock_in")
    .get().s;
  const totalStockOut = db
    .prepare("SELECT COALESCE(SUM(quantity),0) as s FROM stock_out")
    .get().s;

  const totalPestRecords = db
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

  res.json({
    total_areas: totalAreas,
    total_tasks: totalTasks,
    total_planted: totalPlanted,
    total_operations: totalOps,
    total_damages: totalDamages,
    pending_damages: pendingDamages,
    total_materials: totalMaterials,
    low_stock_count: lowStockCount,
    total_stock_in: totalStockIn,
    total_stock_out: totalStockOut,
    total_pest_records: totalPestRecords,
    active_epidemics: activeEpidemics,
    lifted_epidemics: liftedEpidemics,
  });
});

router.get("/areas", (req, res) => {
  const areas = db.prepare("SELECT * FROM areas ORDER BY id").all();
  const result = areas.map((area) => {
    const tasks = db
      .prepare("SELECT * FROM restoration_tasks WHERE area_id = ?")
      .all(area.id);
    const totalPlanted = tasks.reduce((s, t) => s + t.quantity, 0);
    const originalTasks = tasks.filter((t) => !t.is_replant);
    const replantTasks = tasks.filter((t) => t.is_replant);
    const originalPlanted = originalTasks.reduce((s, t) => s + t.quantity, 0);
    const replantPlanted = replantTasks.reduce((s, t) => s + t.quantity, 0);

    let avgSurvival = null;
    const latestRates = [];
    for (const t of originalTasks) {
      const latest = db
        .prepare(
          `
        SELECT survival_rate FROM survival_observations
        WHERE task_id = ? ORDER BY observation_date DESC LIMIT 1
      `,
        )
        .get(t.id);
      if (latest) latestRates.push(latest.survival_rate);
    }
    if (latestRates.length > 0) {
      avgSurvival =
        Math.round(
          (latestRates.reduce((s, r) => s + r, 0) / latestRates.length) * 10,
        ) / 10;
    }

    let replantCoverage = null;
    if (originalTasks.length > 0 && originalPlanted > 0) {
      replantCoverage =
        Math.round((replantPlanted / originalPlanted) * 1000) / 10;
    }

    const ops = db
      .prepare(
        "SELECT COUNT(*) as c FROM maintenance_operations WHERE area_id = ?",
      )
      .get(area.id).c;

    const consumption = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN m.category = '苗木' THEN so.quantity ELSE 0 END),0) as seedling_qty,
          COALESCE(SUM(CASE WHEN m.category = '肥料' THEN so.quantity ELSE 0 END),0) as fertilizer_qty,
          COALESCE(SUM(CASE WHEN m.category = '农药' THEN so.quantity ELSE 0 END),0) as pesticide_qty,
          COUNT(so.id) as out_count
         FROM stock_out so
         LEFT JOIN materials m ON so.material_id = m.id
         WHERE so.area_id = ?`,
      )
      .get(area.id);

    return {
      id: area.id,
      name: area.name,
      slope_aspect: area.slope_aspect,
      soil_condition: area.soil_condition,
      suitable_species: area.suitable_species,
      total_tasks: tasks.length,
      original_tasks: originalTasks.length,
      replant_tasks: replantTasks.length,
      total_planted: totalPlanted,
      original_planted: originalPlanted,
      replant_planted: replantPlanted,
      average_survival: avgSurvival,
      replant_coverage: replantCoverage,
      operation_count: ops,
      material_consumption: consumption,
    };
  });
  res.json(result);
});

router.get("/low-frequency-areas", (req, res) => {
  const { days = 60, min_ops = 2 } = req.query;
  const thresholdDays = parseInt(days, 10);
  const minOps = parseInt(min_ops, 10);
  const dateStr = new Date(Date.now() - thresholdDays * 86400000)
    .toISOString()
    .slice(0, 10);

  const areas = db.prepare("SELECT * FROM areas ORDER BY id").all();
  const lowFreq = [];

  for (const area of areas) {
    const recentOps = db
      .prepare(
        `
      SELECT COUNT(*) as c FROM maintenance_operations
      WHERE area_id = ? AND operation_date >= ?
    `,
      )
      .get(area.id, dateStr).c;

    const totalTasks = db
      .prepare("SELECT COUNT(*) as c FROM restoration_tasks WHERE area_id = ?")
      .get(area.id).c;

    if (totalTasks > 0 && recentOps < minOps) {
      const lastOp = db
        .prepare(
          `
        SELECT operation_date, operation_type FROM maintenance_operations
        WHERE area_id = ? ORDER BY operation_date DESC LIMIT 1
      `,
        )
        .get(area.id);

      lowFreq.push({
        id: area.id,
        name: area.name,
        total_tasks: totalTasks,
        recent_ops_count: recentOps,
        last_operation: lastOp || null,
        threshold_days: thresholdDays,
        min_ops_required: minOps,
        warning: `近${thresholdDays}天仅${recentOps}次作业，低于要求的${minOps}次`,
      });
    }
  }

  lowFreq.sort((a, b) => a.recent_ops_count - b.recent_ops_count);
  res.json(lowFreq);
});

router.get("/survival-trend/:taskId", (req, res) => {
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.taskId);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  const observations = db
    .prepare(
      `
    SELECT observation_date, survival_rate, notes
    FROM survival_observations
    WHERE task_id = ? ORDER BY observation_date
  `,
    )
    .all(req.params.taskId);
  res.json({
    task_id: task.id,
    tree_species: task.tree_species,
    quantity: task.quantity,
    survival_threshold: task.survival_threshold,
    observations,
  });
});

router.get("/operations-summary", (req, res) => {
  const byType = db
    .prepare(
      `
    SELECT operation_type, COUNT(*) as count, COALESCE(SUM(labor_count), 0) as total_labor
    FROM maintenance_operations GROUP BY operation_type ORDER BY count DESC
  `,
    )
    .all();
  const byArea = db
    .prepare(
      `
    SELECT a.id, a.name, COUNT(mo.id) as op_count
    FROM areas a LEFT JOIN maintenance_operations mo ON a.id = mo.area_id
    GROUP BY a.id ORDER BY op_count DESC
  `,
    )
    .all();
  res.json({ by_type: byType, by_area: byArea });
});

router.get("/inventory-summary", (req, res) => {
  const byCategory = db
    .prepare(
      `SELECT category,
        COUNT(*) as item_count,
        COALESCE(SUM(current_stock),0) as total_stock,
        COALESCE(SUM(CASE WHEN current_stock <= safety_stock THEN 1 ELSE 0 END),0) as low_count
       FROM materials GROUP BY category ORDER BY category`,
    )
    .all();

  const lowStockItems = db
    .prepare(
      `SELECT m.*, (m.safety_stock - m.current_stock) as shortfall
       FROM materials m
       WHERE m.current_stock <= m.safety_stock
       ORDER BY (m.safety_stock - m.current_stock) DESC`,
    )
    .all();

  const byAreaConsumption = db
    .prepare(
      `SELECT a.id, a.name,
        COALESCE(SUM(CASE WHEN m.category = '苗木' THEN so.quantity ELSE 0 END),0) as seedling_qty,
        COALESCE(SUM(CASE WHEN m.category = '肥料' THEN so.quantity ELSE 0 END),0) as fertilizer_qty,
        COALESCE(SUM(CASE WHEN m.category = '农药' THEN so.quantity ELSE 0 END),0) as pesticide_qty,
        COUNT(so.id) as out_count
       FROM areas a
       LEFT JOIN stock_out so ON so.area_id = a.id
       LEFT JOIN materials m ON so.material_id = m.id
       GROUP BY a.id ORDER BY a.id`,
    )
    .all();

  const turnover = db
    .prepare(
      `SELECT m.id, m.name, m.category, m.unit, m.current_stock,
        COALESCE(SUM(so.quantity),0) as consumed,
        (m.current_stock + COALESCE(SUM(so.quantity),0)) as total_available
       FROM materials m
       LEFT JOIN stock_out so ON so.material_id = m.id
       GROUP BY m.id
       ORDER BY m.category, consumed DESC`,
    )
    .all()
    .map((r) => ({
      ...r,
      turnover_rate:
        r.total_available > 0
          ? Math.round((r.consumed / r.total_available) * 1000) / 10
          : 0,
    }));

  const inOutTrend = db
    .prepare(
      `SELECT date,
        COALESCE(SUM(in_qty),0) as in_qty,
        COALESCE(SUM(out_qty),0) as out_qty
       FROM (
         SELECT substr(in_date,1,7) as date, quantity as in_qty, 0 as out_qty FROM stock_in
         UNION ALL
         SELECT substr(out_date,1,7) as date, 0 as in_qty, quantity as out_qty FROM stock_out
       )
       GROUP BY date ORDER BY date DESC LIMIT 12`,
    )
    .all();

  res.json({
    by_category: byCategory,
    low_stock_items: lowStockItems,
    by_area_consumption: byAreaConsumption,
    turnover: turnover,
    in_out_trend: inOutTrend,
  });
});

module.exports = router;
