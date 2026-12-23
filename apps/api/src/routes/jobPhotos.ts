import { Router } from 'express';
import multer from 'multer';
import { jobPhotosController } from '../modules/jobs/photos.controller';
import { requireUser, restrictTo } from '../middleware/auth';
import { idempotency } from '../middleware/idempotency';
import { tapTime } from '../middleware/tap-time';
import { catchAsync } from '../utils/catchAsync';

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
});

export const jobPhotosRouter = Router();
jobPhotosRouter.use(requireUser);

jobPhotosRouter.get('/jobs/:jobId/photos', catchAsync(jobPhotosController.list));
jobPhotosRouter.post(
    '/jobs/:jobId/photos',
    // Field write — offline-queued, so it carries an Idempotency-Key. Checked
    // before multer so a replay skips re-parsing the upload.
    idempotency,
    upload.single('photo'),
    tapTime,
    catchAsync(jobPhotosController.upload)
);
jobPhotosRouter.patch('/photos/:photoId', catchAsync(jobPhotosController.setTag));
// Technicians are further limited to their own jobs (and own photos for delete) in the controller.
const photoEditors = restrictTo('ADMIN', 'OFFICE', 'DISPATCHER', 'TECHNICIAN');
jobPhotosRouter.post('/photos/:photoId/markup', photoEditors, catchAsync(jobPhotosController.markup));
jobPhotosRouter.delete('/photos/:photoId', photoEditors, catchAsync(jobPhotosController.remove));
