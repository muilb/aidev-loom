// Java (F08 R13): Maven (`pom.xml`) trước, rồi Gradle (`gradlew.bat`). Script ở gốc repo phải ghi kèm `.\`: lệnh check không tìm
// chương trình trong thư mục hiện tại (02 §6.3).
import type { Detector } from './types.ts';

const POM = 'pom.xml';
const GRADLE = 'gradlew.bat';

export const java: Detector = {
  ecosystem: 'java',
  reads: [],
  detect(files) {
    if (files.has(POM)) {
      const run = files.has('mvnw.cmd') ? '.\\mvnw.cmd -B test' : 'mvn -B test';
      return { checks: [{ name: 'unit', run, file: POM }], notes: files.has(GRADLE) ? ['maven_over_gradle'] : [] };
    }
    return files.has(GRADLE) ? { checks: [{ name: 'unit', run: '.\\gradlew.bat test', file: GRADLE }], notes: [] } : null;
  },
};
