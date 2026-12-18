import express from "express";
import { createAiRouter } from "./aiRouter";
import { createAuthRouter } from "./authRouter";
import { createCabinetRouter } from "./cabinetRouter";
import { createConfigRouter } from "./configRouter";
import { createDocumentsRouter } from "./documentsRouter";
import { createHealthRouter } from "./healthRouter";
import { createOpsRouter } from "./opsRouter";
import { createStateRouter } from "./stateRouter";
import { createTaxRouter } from "./taxRouter";
import { createTrainingRouter } from "./trainingRouter";

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.use(createHealthRouter());
  router.use(createAuthRouter());
  router.use(createConfigRouter());
  router.use(createStateRouter());
  router.use(createTaxRouter());
  router.use(createCabinetRouter());
  router.use(createOpsRouter());
  router.use(createDocumentsRouter());
  router.use(createAiRouter());
  router.use(createTrainingRouter());

  return router;
}
