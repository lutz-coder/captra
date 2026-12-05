-- Sample in the format of the language/moods SQL file (for tests/server/v3_8.test.mjs)
UPDATE book_dna SET dna = json_insert(json_set(dna, '$.axes[7]', 4), '$.tags[#]', 'emotional') WHERE key = 'a|b' AND json_extract(dna, '$.known') = 1 AND json_array_length(dna, '$.axes') = 7; -- A
UPDATE book_dna SET dna = json_insert(json_set(dna, '$.axes[7]', 2), '$.tags[#]', 'nachdenklich') WHERE key = 'c|d' AND json_extract(dna, '$.known') = 1 AND json_array_length(dna, '$.axes') = 7; -- C
