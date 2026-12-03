import { integrateSource } from "../packages/physicalai_source/index.mjs";

const args=process.argv.slice(2);
if(args.length!==2 || args[0]!=="--run-name") {
  process.stderr.write("Usage: node scripts/integrate_physicalai.mjs --run-name <new-name>\n");
  process.exitCode=2;
} else {
  try {
    const result=await integrateSource({runName:args[1]});
    process.stdout.write(JSON.stringify({output_directory:result.output_directory,frames:result.report.frames,gt:result.report.normalized_ground_truth.summary,scientific_evaluation:"NOT_EVALUATED"},null,2)+"\n");
  } catch(error) {process.stderr.write(JSON.stringify({code:error.code,message:error.message,details:error.details})+"\n");process.exitCode=1;}
}
