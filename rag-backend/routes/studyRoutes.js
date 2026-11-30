
import express from "express";
import { generateStudyQuiz } from "../services/studyService.js";

const router = express.Router();

router.post("/quizzes", async (req, res) => {
  try {
    const {
      documentIds,
      questionCount = 5,
      difficulty = "medium",
      topic = "",
    } = req.body ?? {};

    const quiz = await generateStudyQuiz({
      documentIds,
      questionCount,
      difficulty,
      topic,
    });

    return res.status(200).json({
      success: true,
      quiz,
    });
  } catch (error) {
    const status = error.status ?? 500;

    if (status >= 500) {
      console.error("[STUDY QUIZ ERROR]", error.message);
    }

    return res.status(status).json({
      success: false,
      error:
        status >= 500
          ? "Quiz generation failed. Please try again."
          : error.message,
    });
  }
});

export default router;
