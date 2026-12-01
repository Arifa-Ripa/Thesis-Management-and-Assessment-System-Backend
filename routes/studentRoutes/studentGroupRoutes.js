
const express = require("express");
const router = express.Router();

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");

const {
  getMyGroup,
  searchStudents,
  createGroup,
  sendInvitations,
  getMyInvitations,
  respondToInvitation,
  cancelInvitation,
  removeMember,
  deleteGroup,
} = require("../../controllers/studentControllers/studentGroupController");


router.use(authenticateToken);

router.use((req, res, next) => {
  if (req.user?.account_type !== "student") {
    return res.status(403).json({
      message: "Access denied. Students only.",
    });
  }

  next();
});


router.get("/me", getMyGroup);

router.get("/students", searchStudents);

router.get("/invitations", getMyInvitations);

router.patch(
  "/invitations/:invitationId",
  respondToInvitation
);

router.delete(
  "/invitations/:invitationId",
  cancelInvitation
);



router.post("/", createGroup);


router.post(
  "/:groupId/invitations",
  sendInvitations
);


router.delete(
  "/:groupId/members/:enrollmentId",
  removeMember
);


router.delete("/:groupId", deleteGroup);


module.exports = router;
