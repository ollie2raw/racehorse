import { CH2_HIGH_LINE_NODES } from './chapters/ch2HighLine.nodes.ts';
import { CH3_LONG_MARCH_NODES } from './chapters/ch3LongMarch.nodes.ts';
import { CH4_PRESSURE_CIRCUIT_NODES } from './chapters/ch4PressureCircuit.nodes.ts';
import { CH5_IRON_MILE_NODES } from './chapters/ch5IronMile.nodes.ts';
import { CH6_MASTER_TABLE_NODES } from './chapters/ch6MasterTable.nodes.ts';
import { JOURNEY_CHAPTER_2_ID, JOURNEY_CHAPTER_3_ID, JOURNEY_CHAPTER_4_ID, JOURNEY_CHAPTER_5_ID, JOURNEY_CHAPTER_6_ID } from './journeyChapterIds.ts';
import { registerJourneyChapterNodes } from './journeyChapters.ts';

/**
 * Chapters 2-6's node data, registered into the chapter definitions as a side effect of importing this module. It is kept out of
 * the entry bundle: the Journey screen imports it statically (so inside the screen it is there synchronously), the always-loaded
 * code reaches it only through loadJourneyLaterChapters() in journeyChapters.ts.
 */
registerJourneyChapterNodes(JOURNEY_CHAPTER_2_ID, CH2_HIGH_LINE_NODES);
registerJourneyChapterNodes(JOURNEY_CHAPTER_3_ID, CH3_LONG_MARCH_NODES);
registerJourneyChapterNodes(JOURNEY_CHAPTER_4_ID, CH4_PRESSURE_CIRCUIT_NODES);
registerJourneyChapterNodes(JOURNEY_CHAPTER_5_ID, CH5_IRON_MILE_NODES);
registerJourneyChapterNodes(JOURNEY_CHAPTER_6_ID, CH6_MASTER_TABLE_NODES);
