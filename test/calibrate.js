'use strict';
/**
 * Calibration harness. Prints every raw feature and the final score for a set
 * of sample texts, so the anchor points in src/detector.js can be sanity
 * checked against human and AI-style writing.
 *
 * Run: node test/calibrate.js
 */
const D = require('../src/detector');

const SAMPLES = {
  'human: casual email': `Hey Anil, quick update on the vendor thing. I called them twice and got nothing back, so I've emailed the ops lead instead. Honestly I'm not sure they even check that inbox. Give me until Thursday? If it's still quiet I'll just show up at their office, it's ten minutes from here. Also — did you ever get the invoice from March? I can't find it anywhere and finance is asking again.`,

  'human: news report': `The state cabinet approved the water-sharing plan on Monday after four hours of debate, clearing the way for work to begin on the canal next year. Two ministers walked out before the vote. Officials said the first phase would cost about 1,200 crore rupees and take 30 months. Farmers' groups in the district have opposed the route since 2019, arguing that it cuts through 40 hectares of paddy land.`,

  'human: academic abstract': `This paper examines how small retailers in Pune adapted their inventory practices after the 2016 demonetisation. Drawing on 34 interviews conducted between 2017 and 2019, we argue that the shift to digital payments did not, on its own, produce the efficiency gains predicted in the literature. Instead, adaptation depended on pre-existing relationships with wholesalers. The findings complicate accounts that treat payment infrastructure as a sufficient condition for formalisation.`,

  'human: non-native student': `In my opinion, social media give many problem for young people. First, they cannot sleep well because they use phone until midnight. My cousin is example, he always tired in school. But I think also it help to keep friendship with old friends, so it is not only bad thing. The teacher should talk about this in class maybe.`,

  'ai: chatgpt essay': `In today's fast-paced world, social media has become an integral part of our daily lives. It is important to note that while these platforms offer numerous benefits, they also present significant challenges. Furthermore, the impact of social media on mental health has been widely documented. Moreover, excessive usage can lead to decreased productivity and strained relationships. Additionally, it is crucial to consider the role of digital literacy in mitigating these risks. In conclusion, a balanced approach that leverages the benefits while addressing the drawbacks is essential for fostering a healthier digital environment.`,

  'ai: blog post': `Artificial intelligence is reshaping the way businesses operate across every sector. By leveraging machine learning algorithms, organisations can unlock the potential of their data and gain valuable insights that were previously inaccessible. This paradigm shift is not merely a technological upgrade; it represents a fundamental change in how value is created. Furthermore, the integration of AI into existing workflows can seamlessly enhance decision-making processes. Ultimately, companies that embrace these cutting-edge solutions will be well-positioned to thrive in an ever-evolving landscape.`,

  'ai: corporate report': `The implementation of the new framework plays a pivotal role in enhancing organisational efficiency. It is worth noting that the transition requires a comprehensive understanding of existing processes. Moreover, stakeholder engagement is a testament to the commitment of leadership. Additionally, the robust governance structure ensures accountability at every level. In summary, this multifaceted approach underscores the importance of sustained investment in human capital, thereby fostering a culture of continuous improvement.`,

  'ai: product copy': `Our platform is designed to help teams collaborate seamlessly. With a cutting-edge interface and robust security features, it empowers organisations to work smarter. The intuitive dashboard provides valuable insights, allowing you to make data-driven decisions with confidence. Whether you are a growing startup or an established enterprise, our solution adapts to your needs. Furthermore, our dedicated support team is always available to help you navigate any challenges.`
};

const rows = [];
for (const [name, text] of Object.entries(SAMPLES)) {
  const a = D.analyze(text);
  rows.push({ name, a });
}

const featKeys = D.features.map((f) => f.key);
console.log('\n=== raw feature values ===');
console.log(['sample'.padEnd(24), 'words', 'score', ...featKeys.map((k) => k.slice(0, 9))].join(' | '));
for (const { name, a } of rows) {
  const raw = {};
  a.features.forEach((f) => { raw[f.key] = f.value; });
  console.log([
    name.padEnd(24),
    String(a.stats.words).padStart(5),
    String(a.score).padStart(5),
    ...featKeys.map((k) => String(Number(raw[k]).toFixed(2)).padStart(9))
  ].join(' | '));
}

console.log('\n=== verdicts ===');
for (const { name, a } of rows) {
  console.log(`${name.padEnd(24)} ${String(a.score).padStart(3)}  ${a.band.padEnd(22)} confidence=${a.confidence.label}`);
}

const human = rows.filter((r) => r.name.startsWith('human')).map((r) => r.a.score);
const ai = rows.filter((r) => r.name.startsWith('ai')).map((r) => r.a.score);
const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
console.log('\nhuman mean', avg(human), 'max', Math.max(...human));
console.log('ai    mean', avg(ai), 'min', Math.min(...ai));
console.log('separation', Math.min(...ai) - Math.max(...human));
const m = rows[0].a.model;
console.log('\nmodel: ' + m.dataset + ', ' + m.docs + ' docs, in-dataset AUC ' + m.auc +
  ', held-out AUC ' + m.holdout.auc + ' (n=' + m.holdout.n + ')');
console.log('at score >= ' + Math.round(m.thresholds.ai * 100) + ': recall ' +
  Math.round(m.holdout.recallAtAi * 100) + '% of AI, false positives ' +
  Math.round(m.holdout.fprAtAi * 100) + '% of human');
