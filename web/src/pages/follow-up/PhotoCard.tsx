import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { ImagePlus, UploadCloud, Camera, Sparkles, X } from 'lucide-react';
import { api } from '../../api/client';
import { cn } from '../../lib/utils';
import { extractDroppedImages } from '../../lib/dropFiles';

export interface PhotoCardProps {
  images: string[];
  setImages: React.Dispatch<React.SetStateAction<string[]>>;
  uploading: boolean;
  dragging: boolean;
  setDragging: (v: boolean) => void;
  fileRef: React.MutableRefObject<HTMLInputElement | null>;
  cameraRef: React.MutableRefObject<HTMLInputElement | null>;
  uploadFiles: (files: FileList | File[], source?: 'drop' | 'paste' | 'picker') => Promise<void>;
  onPaste: (e: React.ClipboardEvent) => void;
  isTouch: boolean;
  extractingObservations: boolean;
  extractObservations: () => Promise<void>;
  photoMin: number;
}

export function PhotoCard({
  images,
  setImages,
  uploading,
  dragging,
  setDragging,
  fileRef,
  cameraRef,
  uploadFiles,
  onPaste,
  isTouch,
  extractingObservations,
  extractObservations,
  photoMin,
}: PhotoCardProps) {
  return (
    <Card>
      <CardHeader
        title="课堂图片"
        description={`流程打卡要求不少于 ${photoMin} 张；支持粘贴截图、拖拽或点击上传`}
        icon={<ImagePlus className="h-4 w-4" />}
        action={
          <div className="flex items-center gap-2">
            {images.length > 0 && (
              <Badge tone={images.length >= photoMin ? 'success' : 'warning'}>
                {images.length} / {photoMin} 张
              </Badge>
            )}
            {images.length > 0 && !extractingObservations && (
              <Button
                variant="outline"
                size="sm"
                onClick={extractObservations}
                icon={<Sparkles className="h-3.5 w-3.5" />}
                className="gap-1"
              >
                提取观察
              </Button>
            )}
            {images.length > 0 && extractingObservations && (
              <Button variant="outline" size="sm" disabled>
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
                提取中…
              </Button>
            )}
          </div>
        }
      />
      <div className="p-5">
        <div
          data-testid="dropzone"
          onPaste={onPaste}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);

            // 必须在事件内同步提取：事件结束后 dataTransfer 会被清空
            const { files } = extractDroppedImages(e.dataTransfer);

            uploadFiles(files, 'drop');
          }}
          onClick={() => fileRef.current?.click()}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-all duration-200',
            dragging
              ? 'border-brand-400 bg-brand-50/60 dark:bg-brand-900/30'
              : 'border-slate-200 dark:border-slate-700/60 hover:border-brand-300 hover:bg-slate-50/60 dark:hover:bg-slate-900/50',
          )}
        >
          {uploading ? (
            <>
              <UploadCloud className="mb-2 h-7 w-7 animate-pulse text-brand-400" />
              <p className="text-sm text-slate-500 dark:text-slate-400">上传中…</p>
            </>
          ) : (
            <>
              <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-brand-50">
                <ImagePlus className="h-5 w-5 text-brand-500" />
              </div>
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {isTouch ? '拍照或从相册选择' : '点击上传或粘贴图片'}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">支持 JPG / PNG / WebP，单张最大 10MB</p>
            </>
          )}

          {/* 手机端：直接调起相机拍作业，省掉"先拍照再选图" */}
          {isTouch && (
            <div className="mt-3 flex justify-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cameraRef.current?.click();
                }}
                className="flex items-center gap-1.5 rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 dark:text-brand-300 ring-1 ring-brand-200 dark:ring-brand-800/50"
              >
                <Camera className="h-3.5 w-3.5" />
                拍照
              </button>
            </div>
          )}

          <input
            ref={fileRef}
            data-testid="file-input"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) uploadFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {/* capture=environment 让手机直接开后置摄像头 */}
          <input
            ref={cameraRef}
            data-testid="camera-input"
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) uploadFiles(e.target.files, 'picker');
              e.target.value = '';
            }}
          />
        </div>

        {images.length > 0 && (
          <div className="mt-3 grid grid-cols-4 gap-2.5">
            {images.map((img, i) => (
              <div
                key={i}
                className="group relative aspect-square overflow-hidden rounded-xl ring-1 ring-slate-200 dark:ring-slate-700"
              >
                <img
                  src={'/uploads/' + img}
                  alt={'图片 ' + (i + 1)}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <button
                  data-testid="remove-image"
                  title="移除图片"
                  onClick={() => {
                    // 顺带删除服务端的暂存文件（没保存回访的图不该留盘）。
                    // 已提交的正式归档会被接口拒绝，这里静默忽略即可。
                    api
                      .request('/upload', {
                        method: 'DELETE',
                        body: JSON.stringify({ path: img }),
                      })
                      .catch(() => {});
                    setImages((prev) => prev.filter((_, idx) => idx !== i));
                  }}
                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/60 text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
