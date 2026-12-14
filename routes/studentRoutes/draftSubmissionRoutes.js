const express = require("express");
const router = express.Router();

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");

const {
  getDraftPosts,
  submitDraft,
} = require("../../controllers/studentControllers/draftSubmissionController");


// CHECK STUDENT ACCOUNT
const requireStudent = (req, res, next) => {
  if (req.user.account_type !== "student") {
    return res.status(403).json({
      success: false,
      message: "Only students can access this resource.",
    });
  }

  next();
};


// STUDENT DRAFT SUBMISSION ROUTES

router.get(
  "/",
  authenticateToken,
  requireStudent,
  getDraftPosts
);

router.post(
  "/:postId",
  authenticateToken,
  requireStudent,
  submitDraft
);


module.exports = router;