
const express = require("express");
const router = express.Router();

const {
    getDirectorProfile,
    updateDirectorProfile,
    changeDirectorPassword
} = require("../../controllers/directorControllers/directorProfileController");

const {
    authenticateToken
} = require("../../middleware/authMiddleware");


router.get("/", authenticateToken, getDirectorProfile);
router.put("/", authenticateToken, updateDirectorProfile);
router.patch("/password", authenticateToken, changeDirectorPassword);

module.exports = router;
