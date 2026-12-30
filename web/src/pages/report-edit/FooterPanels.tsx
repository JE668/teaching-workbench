import { Textarea } from '../../components/ui/Field';
import { Card, CardBody } from '../../components/ui/Card';
import { ReferencePanel } from '../../components/ReferencePanel';
import { StudentProfilePanel } from '../../components/StudentProfile';
import type { MonthlyReport } from '../../types/reports';

export function FooterPanels({
  report,
  onFarewellChange,
  onFarewellBlur,
  onSyncReference,
}: {
  report: MonthlyReport;
  onFarewellChange: (value: string) => void;
  onFarewellBlur: (value: string) => void;
  onSyncReference: (targetField: 'summary_intro' | 'plan_intro', content: string) => void;
}) {
  return (
    <>
      <Card>
        <CardBody className="p-5">
          <Textarea
            label="结尾祝福语"
            placeholder="对家长的寄语，导出时会附在文件末尾"
            value={report.farewell}
            onChange={(e) => onFarewellChange(e.target.value)}
            onBlur={(e) => onFarewellBlur(e.target.value)}
            rows={3}
          />
        </CardBody>
      </Card>

      {/* 双向引用面板：已加载的报告才有 ID 可建立引用 */}
      {report && (
        <div className="mt-6">
          <ReferencePanel
            entityType="report"
            entityId={report.id}
            currentEntityLabel="本报告"
            onSync={({ targetField, content }) => {
              onSyncReference(targetField, content);
            }}
          />
        </div>
      )}

      {/* 学生画像面板：报告有学生 ID 才有 ID 可显示画像 */}
      {report?.student_id && (
        <div className="mt-6">
          <StudentProfilePanel
            studentId={report.student_id}
            studentName={report.student_name}
            entityType="report"
            entityId={report.id}
          />
        </div>
      )}
    </>
  );
}
