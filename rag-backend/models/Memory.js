
import mongoose from "mongoose";

const memorySchema = new mongoose.Schema(
  {
    category: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 50,
    },

    key: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },

    value: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },

    source: {
      type: String,
      enum: ["user", "assistant"],
      default: "user",
    },

    active: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate active facts with the same category and key.
memorySchema.index(
  { category: 1, key: 1 },
  { unique: true }
);

memorySchema.index({ active: 1, updatedAt: -1 });

const Memory = mongoose.model("Memory", memorySchema);

export default Memory;
