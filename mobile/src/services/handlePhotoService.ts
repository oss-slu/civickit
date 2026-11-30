import { CreatePhotoDTO, resolvePhotoTakenAt } from "@civickit/shared";
import { colors, palette } from "../styles";
import { showMessage } from "react-native-flash-message";
import { uploadPhotos } from "./cloudinaryService";

export const handlePhotoUpload = async (images: any[], photoMetadata: any, navigation: any, performanceLog: any, fallbackTakenAt: string, setIsLoading: (arg0: boolean) => void) => {
    let photos: CreatePhotoDTO[] = [];
    if (images.length > 0) {
        try {
            const imageUploadStartTime = Date.now();
            showMessage({
                message: "Uploading images...",
                backgroundColor: palette.ckGreen,
                color: colors.textContrast
            });

            photos = await uploadPhotos(
                images.map((uri, index) => ({
                    uri,
                    ...resolvePhotoTakenAt(photoMetadata[index] ?? {}, fallbackTakenAt),
                })),
            );

            performanceLog.times.imageUploadMs = Date.now() - imageUploadStartTime;

            return photos
        } catch (uploadError) {
            setIsLoading(false);
            navigation.push('Error', { errorMessage: 'Image upload to Cloudinary failed' });
            throw uploadError;
        }
    }
}