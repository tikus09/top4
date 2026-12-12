// A few real sets to use as examples (home page shelf, style guide)
// before the set catalogue is in the database.
// Photo URLs are written the way Rebrickable's sets.csv gives them (img_url).
// Once the import exists (step 6), these can come from the database instead.

const photo = (setNum: string) => `https://cdn.rebrickable.com/media/sets/${setNum}.jpg`;

export const sampleSets = [
	{ setNum: '21310-1', name: 'Old Fishing Store', year: 2017, imgUrl: photo('21310-1') },
	{ setNum: '6080-1', name: "King's Castle", year: 1984, imgUrl: photo('6080-1') },
	{ setNum: '10283-1', name: 'NASA Space Shuttle Discovery', year: 2021, imgUrl: photo('10283-1') },
	{ setNum: '21318-1', name: 'Tree House', year: 2019, imgUrl: photo('21318-1') },
];
