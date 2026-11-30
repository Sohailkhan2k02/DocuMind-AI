import { Router } from "express";
import { queryDocuments } from "../controllers/ragController.js";
const router = Router();
router.post("/query", queryDocuments);
export default router;
