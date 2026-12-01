const express = require("express");
const router = express.Router();

const {
  getAssignedGroups,
  getSubmissionPosts,
  createSubmissionPost,
  updateSubmissionPost,
  deleteSubmissionPost,
  toggleSubmissionPostStatus,
  getSupervisorSessions
} = require("../../controllers/teacherControllers/createPostController");

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");


router.use(authenticateToken);

router.use((req, res, next) => {
  if (req.user.account_type !== "teacher") {
    return res.status(403).json({
      message: "Access denied. Teachers only.",
    });
  }

  next();
});


router.get("/groups", getAssignedGroups);

router.get("/posts", getSubmissionPosts);

router.get("/sessions", getSupervisorSessions);

router.post("/posts", createSubmissionPost);

router.put("/posts/:postId", updateSubmissionPost);

router.delete("/posts/:postId", deleteSubmissionPost);

router.patch(
  "/posts/:postId/status",
  toggleSubmissionPostStatus
);

module.exports = router;