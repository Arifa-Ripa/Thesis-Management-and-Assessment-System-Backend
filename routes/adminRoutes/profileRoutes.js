
const express = require("express");
const router = express.Router();

const profileController = require("../../controllers/adminControllers/profileController");
const { authenticateToken } = require("../../middleware/authMiddleware");

router.get("/", authenticateToken, profileController.getProfile);

// Update profile information.
router.put("/", authenticateToken, profileController.updateProfile);

// Change the logged-in user's password.
router.patch("/password", authenticateToken, profileController.changePassword);

module.exports = router;
