// .NET (F08 R13): đúng một `*.sln` hoặc `*.slnx` ở gốc. Nhiều file thì để người dùng tự chọn; tên file không vào lệnh.
import type { Detector } from './types.ts';

export const dotnet: Detector = {
  ecosystem: 'dotnet',
  reads: [],
  detect(files) {
    const [file, ...others] = files.names.filter((n) => /\.slnx?$/i.test(n));
    if (file === undefined) return null;
    if (others.length > 0) return { checks: [], notes: ['multiple_solutions'] };
    return { checks: [{ name: 'build', run: 'dotnet build', file }, { name: 'unit', run: 'dotnet test', file }] };
  },
};
