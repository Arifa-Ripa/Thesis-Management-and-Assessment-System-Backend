const express = require("express");
const router = express.Router();

const {
    getAllNotices,
    createNotice,
    updateNotice,
    deleteNotice,
    getMyNotices
} = require("../../controllers/directorControllers/noticeController");

const {
    authenticateToken
} = require("../../middleware/authMiddleware");

const requireDirector = (req, res, next) => {
    if (req.user.account_type !== "director") {
        return res.status(403).json({
            message: "Access denied. Director only."
        });
    }

    next();
};

// Recipients can view their own notices
router.get("/my", authenticateToken, getMyNotices);

// Only Director can manage notices
router.use(authenticateToken, requireDirector);

router.get("/", getAllNotices);
router.post("/", createNotice);
router.put("/:noticeId", updateNotice);
router.delete("/:noticeId", deleteNotice);

module.exports = router;