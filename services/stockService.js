const db = require("../db/database");

class StockService {
  static checkMaterialExists(materialId) {
    const mat = db
      .prepare("SELECT id, name, current_stock, safety_stock, unit FROM materials WHERE id = ?")
      .get(materialId);
    if (!mat) {
      throw new Error(`物料ID ${materialId} 不存在`);
    }
    return mat;
  }

  static checkStockSufficient(materialId, quantity) {
    const mat = this.checkMaterialExists(materialId);
    if (mat.current_stock < quantity) {
      throw new Error(
        `【${mat.name}】库存不足：当前 ${mat.current_stock}${mat.unit}，需要 ${quantity}${mat.unit}`,
      );
    }
    return mat;
  }

  static deductStock(materialId, quantity) {
    db.prepare("UPDATE materials SET current_stock = current_stock - ? WHERE id = ?").run(
      quantity,
      materialId,
    );
  }

  static restoreStock(materialId, quantity) {
    db.prepare("UPDATE materials SET current_stock = current_stock + ? WHERE id = ?").run(
      quantity,
      materialId,
    );
  }

  static checkSafetyStock(materialId) {
    const after = db
      .prepare("SELECT current_stock, safety_stock, name, unit, id FROM materials WHERE id = ?")
      .get(materialId);
    if (after.current_stock <= after.safety_stock) {
      return {
        material_id: after.id,
        name: after.name,
        current_stock: after.current_stock,
        safety_stock: after.safety_stock,
        unit: after.unit,
      };
    }
    return null;
  }

  static processStockOut({
    materialId,
    quantity,
    outType,
    operationId = null,
    taskId = null,
    areaId,
    outDate,
    operator = "",
    notes = "",
  }) {
    this.checkStockSufficient(materialId, quantity);

    db.prepare(
      `INSERT INTO stock_out (material_id, quantity, out_type, operation_id, task_id, area_id, out_date, operator, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(materialId, quantity, outType, operationId, taskId, areaId, outDate, operator, notes);

    this.deductStock(materialId, quantity);

    return this.checkSafetyStock(materialId);
  }

  static processBatchStockOut(items, context) {
    const warnings = [];
    for (const item of items) {
      const warning = this.processStockOut({
        materialId: item.material_id,
        quantity: item.quantity,
        outType: context.outType || "作业领用",
        operationId: context.operationId,
        taskId: context.taskId,
        areaId: context.areaId,
        outDate: context.outDate,
        operator: item.operator || context.operator || "",
        notes: item.notes || context.notes || "",
      });
      if (warning) warnings.push(warning);
    }
    return warnings;
  }

  static rollbackStockOutsByOperationId(operationId) {
    const outs = db
      .prepare("SELECT material_id, quantity FROM stock_out WHERE operation_id = ?")
      .all(operationId);
    for (const o of outs) {
      this.restoreStock(o.material_id, o.quantity);
    }
    db.prepare("DELETE FROM stock_out WHERE operation_id = ?").run(operationId);
  }

  static rollbackStockOutsByTaskId(taskId) {
    const outs = db
      .prepare("SELECT material_id, quantity FROM stock_out WHERE task_id = ?")
      .all(taskId);
    for (const o of outs) {
      this.restoreStock(o.material_id, o.quantity);
    }
    db.prepare("DELETE FROM stock_out WHERE task_id = ?").run(taskId);
  }
}

module.exports = StockService;
