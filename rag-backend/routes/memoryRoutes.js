import { Router } from "express";
import {
  listMemories,
  updateMemory,
  deleteMemory,
} from "../controllers/memoryController.js";

const router = Router();

router.get("/", listMemories);
router.patch("/:id", updateMemory);
router.delete("/:id", deleteMemory);

export default router;