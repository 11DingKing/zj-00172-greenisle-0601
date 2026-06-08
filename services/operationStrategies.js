const db = require("../db/database");
const StockService = require("./stockService");

const VALID_OPERATION_TYPES = ["浇灌", "施肥", "病虫害防治", "除草"];

class OperationStrategy {
  constructor(operationType) {
    this.operationType = operationType;
  }

  validate(payload) {
    if (!payload.area_id || !payload.operation_type || !payload.operation_date) {
      throw new Error("缺少必填字段");
    }
    if (!VALID_OPERATION_TYPES.includes(payload.operation_type)) {
      throw new Error("作业类型无效，应为：浇灌、施肥、病虫害防治、除草");
    }
  }

  beforeCreate(payload) {
    return payload;
  }

  afterCreate(operationId, payload) {
    const warnings = [];
    if (payload.stock_items && payload.stock_items.length > 0) {
      warnings.push(
        ...StockService.processBatchStockOut(payload.stock_items, {
          outType: "作业领用",
          operationId,
          areaId: payload.area_id,
          outDate: payload.operation_date,
          notes: `养护作业：${payload.operation_type}`,
        }),
      );
    }
    return warnings;
  }

  buildOperationData(payload) {
    return {
      area_id: payload.area_id,
      operation_type: payload.operation_type,
      labor_count: payload.labor_count || 0,
      materials: payload.materials || "",
      operation_date: payload.operation_date,
      notes: payload.notes || "",
    };
  }
}

class WateringStrategy extends OperationStrategy {
  constructor() {
    super("浇灌");
  }
}

class FertilizingStrategy extends OperationStrategy {
  constructor() {
    super("施肥");
  }
}

class PestControlStrategy extends OperationStrategy {
  constructor() {
    super("病虫害防治");
  }
}

class WeedingStrategy extends OperationStrategy {
  constructor() {
    super("除草");
  }
}

const strategyRegistry = {
  浇灌: WateringStrategy,
  施肥: FertilizingStrategy,
  病虫害防治: PestControlStrategy,
  除草: WeedingStrategy,
};

function getStrategy(operationType) {
  const StrategyClass = strategyRegistry[operationType];
  if (!StrategyClass) {
    throw new Error("作业类型无效，应为：浇灌、施肥、病虫害防治、除草");
  }
  return new StrategyClass();
}

function registerStrategy(operationType, StrategyClass) {
  strategyRegistry[operationType] = StrategyClass;
  if (!VALID_OPERATION_TYPES.includes(operationType)) {
    VALID_OPERATION_TYPES.push(operationType);
  }
}

module.exports = {
  OperationStrategy,
  WateringStrategy,
  FertilizingStrategy,
  PestControlStrategy,
  WeedingStrategy,
  getStrategy,
  registerStrategy,
  VALID_OPERATION_TYPES,
};
